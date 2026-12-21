package app.quik.shared.inbox

import app.quik.shared.db.MemoWithDetails
import app.quik.shared.db.QuikDatabase
import app.quik.shared.db.TombstoneEntity
import app.quik.shared.db.inTransaction
import app.quik.shared.db.toEntity
import app.quik.shared.db.toModel
import app.quik.shared.llm.JudgeCandidate
import app.quik.shared.llm.JudgeMemo
import app.quik.shared.llm.JudgeResult
import app.quik.shared.llm.LlmRouting
import app.quik.shared.llm.UnavailableReason
import app.quik.shared.model.Attachment
import app.quik.shared.model.Condition
import app.quik.shared.model.Delivery
import app.quik.shared.model.DeliveryStatus
import app.quik.shared.model.EntryPoint
import app.quik.shared.model.Memo
import app.quik.shared.model.SendMode
import app.quik.shared.model.contentKinds
import app.quik.shared.model.extractUrls
import app.quik.shared.routing.MemoFacts
import app.quik.shared.routing.RuleEngine
import app.quik.shared.sync.SyncEngine.Companion.toDto
import app.quik.shared.sync.digest
import app.quik.shared.xpost.XDownload
import app.quik.shared.xpost.XFailure
import app.quik.shared.xpost.XImport
import app.quik.shared.xpost.XReadResult
import app.quik.shared.xpost.xPostIds

/** What [InboxService.judge] did for a memo. */
sealed interface JudgeOutcome {
    /** The LLM matched rules; [deliveries] sends now wait for the user's confirmation. */
    data class Routed(
        val deliveries: Int,
    ) : JudgeOutcome

    /** The LLM answered that no candidate rule matches. */
    data object NoMatch : JudgeOutcome

    /** No enabled rule with a fuzzy condition applies to the memo; nothing was sent to the LLM. */
    data object NoCandidates : JudgeOutcome

    /** The memo is gone, archived, or already routed; nothing was sent to the LLM. */
    data object Skipped : JudgeOutcome

    /** No judgement was obtained; the memo stays unprocessed. [message] is shown to the user. */
    data class Unavailable(
        val reason: UnavailableReason,
        val message: String,
    ) : JudgeOutcome
}

/** Saves memos and moves them through the Inbox (inbox, routing-rules and llm-routing specs). */
class InboxService(
    private val db: QuikDatabase,
    private val clock: Clock,
    private val ids: IdGenerator,
    private val scheduler: DeliveryScheduler,
    private val notifier: InboxNotifier,
    private val files: FileRemover = FileRemover {},
    /** Judges fuzzy conditions; null leaves rules that have one unmatched, as before LLM routing existed. */
    private val llm: LlmRouting? = null,
    /** Imports X posts before the rules run; null leaves a post URL as a plain URL. */
    private val x: XImport? = null,
) {
    /** Saves a memo right away; the rules run later, when the capture is complete. Returns the memo id. */
    suspend fun capture(
        body: String,
        entryPoint: EntryPoint,
        sourceApp: String?,
        files: List<StoredFile>,
    ): String {
        val memo = Memo(ids.newId(), body, clock.nowMillis(), entryPoint, sourceApp, evaluated = false)
        val attachments =
            files.map { Attachment(ids.newId(), memo.id, it.path, it.mimeType, it.fileName, it.sizeBytes) }
        db.memoDao().insertMemoWithAttachments(memo.toEntity(), attachments.map { it.toEntity() })
        return memo.id
    }

    /**
     * Runs the rules once for a captured memo and creates its deliveries. A memo that links to an X post gets the
     * post's media and links first (x-post-media spec); when that fails for now, the memo stays unevaluated, another
     * try is scheduled and false is returned. [lastAttempt] gives up on such a failure and runs the rules anyway.
     * Deterministic rules come first; only a memo none of them matched is judged by the LLM, outside the transaction
     * so the database is not held during the call.
     */
    suspend fun evaluate(
        memoId: String,
        lastAttempt: Boolean = false,
    ): Boolean {
        if (x != null && !importPosts(x, memoId) && !lastAttempt) {
            x.scheduler.schedule(memoId)
            return false
        }
        var askLlm = false
        val created =
            db.inTransaction {
                val details = db.memoDao().getMemo(memoId) ?: return@inTransaction emptyList()
                if (details.memo.evaluated) return@inTransaction emptyList()
                val facts = details.facts()
                val rules = db.ruleDao().all().map { it.toModel() }
                val deliveries =
                    RuleEngine.evaluate(facts, rules).map { decision ->
                        Delivery(
                            id = ids.newId(),
                            memoId = memoId,
                            destinationId = decision.destinationId,
                            ruleId = decision.ruleId,
                            status =
                                when (decision.sendMode) {
                                    SendMode.AUTO -> DeliveryStatus.PENDING
                                    SendMode.CONFIRM -> DeliveryStatus.AWAITING_CONFIRMATION
                                },
                        )
                    }
                if (deliveries.isNotEmpty()) db.deliveryDao().insert(deliveries.map { it.toEntity() })
                // Marked before the LLM is asked: a retry judges fuzzy rules only and never runs these rules again.
                db.memoDao().markEvaluated(memoId)
                askLlm = llm != null && deliveries.isEmpty() && RuleEngine.fuzzyCandidates(facts, rules).isNotEmpty()
                deliveries
            }
        announce(memoId, created)
        if (askLlm) {
            val outcome = judge(memoId)
            if (outcome is JudgeOutcome.Unavailable && outcome.reason == UnavailableReason.TEMPORARY) llm?.scheduler?.schedule(memoId)
        }
        return true
    }

    /**
     * Adds the images, videos and links of the X posts an unevaluated memo links to. Returns false when something
     * failed that is worth another try; what was added so far stays, and attachment ids derived from the memo and the
     * media key keep a later try from adding it twice.
     */
    private suspend fun importPosts(
        x: XImport,
        memoId: String,
    ): Boolean {
        val details = db.memoDao().getMemo(memoId) ?: return true
        if (details.memo.evaluated) return true
        val postIds = xPostIds(details.memo.body).take(XImport.MAX_POSTS)
        val have = details.attachments.map { it.id }.toMutableSet()
        val links = mutableListOf<String>()
        var tooLarge = 0
        var complete = true
        for (postId in postIds) {
            val post =
                when (val read = x.reader.read(postId)) {
                    is XReadResult.Read -> read.post
                    is XReadResult.Unavailable ->
                        when (read.reason) {
                            XFailure.NOT_CONFIGURED -> return true
                            XFailure.TEMPORARY -> {
                                complete = false
                                continue
                            }
                            XFailure.PERMANENT -> continue
                        }
                }
            links += post.links
            for (media in post.media) {
                val attachmentId = "$memoId-x-${media.key}"
                if (attachmentId in have) continue
                when (val got = x.downloader.download(media)) {
                    is XDownload.Got -> {
                        val path = x.files.write(got.fileName, got.bytes)
                        val attachment = Attachment(attachmentId, memoId, path, got.mimeType, got.fileName, got.bytes.size.toLong())
                        db.memoDao().insertAttachments(listOf(attachment.toEntity()))
                        db.memoDao().touch(memoId, clock.nowMillis())
                        have += attachmentId
                    }
                    XDownload.TooLarge -> tooLarge++
                    XDownload.Skipped -> Unit
                    is XDownload.Temporary -> complete = false
                }
            }
        }
        // The body is read again: the user may have edited it while the posts were fetched.
        val body =
            db
                .memoDao()
                .getMemo(memoId)
                ?.memo
                ?.body ?: return true
        val known = extractUrls(body).toSet()
        val added =
            buildList {
                val fresh = links.distinct().filterNot { it in known }
                if (fresh.isNotEmpty()) add("リンク先:\n" + fresh.joinToString("\n"))
                val note = "（25MBを超える動画${tooLarge}件は取得していません）"
                if (tooLarge > 0 && note !in body) add(note)
            }
        if (added.isNotEmpty()) db.memoDao().updateBody(memoId, body + "\n\n" + added.joinToString("\n\n"), clock.nowMillis())
        return complete
    }

    /**
     * Asks the LLM which rules with a fuzzy condition an unprocessed memo matches (llm-routing spec). Every match
     * becomes a delivery awaiting confirmation, whatever the rule's send mode: this is the only place LLM matches
     * turn into deliveries, and it never creates a pending one (PRODUCT.md, principle 3). Rules without a fuzzy
     * condition are not evaluated here. Schedules nothing; the caller decides whether to try again.
     */
    suspend fun judge(memoId: String): JudgeOutcome {
        val details = db.memoDao().getMemo(memoId) ?: return JudgeOutcome.Skipped
        if (details.memo.archivedAt != null || details.deliveries.isNotEmpty()) return JudgeOutcome.Skipped
        val facts = details.facts()
        val candidates = RuleEngine.fuzzyCandidates(facts, db.ruleDao().all().map { it.toModel() })
        if (candidates.isEmpty()) return JudgeOutcome.NoCandidates
        if (facts.body.length > LlmRouting.MAX_BODY_CHARS) {
            return JudgeOutcome.Unavailable(
                UnavailableReason.PERMANENT,
                "本文が${LlmRouting.MAX_BODY_CHARS}文字を超えるため、LLMの判定を求めませんでした。",
            )
        }
        val routing =
            llm ?: return JudgeOutcome.Unavailable(UnavailableReason.NOT_CONFIGURED, "LLMの判定は設定されていません。")
        val result =
            routing.judge.judge(
                JudgeMemo(facts.body, contentKinds(facts.body, facts.attachments)),
                candidates.map { rule ->
                    JudgeCandidate(rule.id, rule.conditions.filterIsInstance<Condition.Fuzzy>().map { it.text })
                },
            )
        val matchedIds =
            when (result) {
                is JudgeResult.Unavailable -> return JudgeOutcome.Unavailable(result.reason, result.message)
                is JudgeResult.Matched -> result.ruleIds.toSet()
            }
        // The answer is trusted only as a choice among the candidates that were sent.
        if (!candidates.map { it.id }.containsAll(matchedIds)) {
            return JudgeOutcome.Unavailable(UnavailableReason.PERMANENT, "LLMの応答が候補にないルールを指していたため、使いませんでした。")
        }
        val matched = mutableListOf<Delivery>()
        for (rule in candidates.filter { it.id in matchedIds }) {
            matched +=
                Delivery(
                    id = ids.newId(),
                    memoId = memoId,
                    destinationId = rule.destinationId,
                    ruleId = rule.id,
                    status = DeliveryStatus.AWAITING_CONFIRMATION,
                )
            if (!rule.continueEvaluation) break
        }
        if (matched.isEmpty()) return JudgeOutcome.NoMatch
        val inserted =
            db.inTransaction {
                // The user may have routed or deleted the memo while the LLM was answering.
                val current = db.memoDao().getMemo(memoId) ?: return@inTransaction false
                if (current.memo.archivedAt != null || current.deliveries.isNotEmpty()) return@inTransaction false
                db.deliveryDao().insert(matched.map { it.toEntity() })
                true
            }
        if (!inserted) return JudgeOutcome.Skipped
        announce(memoId, matched)
        return JudgeOutcome.Routed(matched.size)
    }

    private fun MemoWithDetails.facts() =
        MemoFacts(
            body = memo.body,
            entryPoint = EntryPoint.valueOf(memo.entryPoint),
            sourceApp = memo.sourceApp,
            attachments = attachments.map { it.toModel() },
        )

    /**
     * Evaluates memos left unevaluated, for example when the process died while the share screen was open.
     * Only memos created before [createdBefore] (the process start) are touched, so a capture still open in this
     * process is never evaluated before the user closes it.
     */
    suspend fun evaluatePending(createdBefore: Long) {
        db
            .memoDao()
            .unevaluatedMemos()
            .filter { it.memo.createdAt < createdBefore }
            .forEach { evaluate(it.memo.id) }
    }

    /** Appends text the user added on the share screen. */
    suspend fun appendBody(
        memoId: String,
        addition: String,
    ) {
        if (addition.isBlank()) return
        val current = db.memoDao().getMemo(memoId)?.memo ?: return
        val body = if (current.body.isBlank()) addition.trim() else current.body + "\n" + addition.trim()
        db.memoDao().updateBody(memoId, body, clock.nowMillis())
    }

    private fun announce(
        memoId: String,
        deliveries: List<Delivery>,
    ) {
        deliveries.filter { it.status == DeliveryStatus.PENDING }.forEach { scheduler.schedule(it.id) }
        val awaiting = deliveries.filter { it.status == DeliveryStatus.AWAITING_CONFIRMATION }
        if (awaiting.isNotEmpty()) notifier.awaitingConfirmation(memoId, awaiting)
    }

    /** The user picked a destination in the Inbox (inbox spec, "手動の振り分け"). */
    suspend fun route(
        memoId: String,
        destinationId: String,
    ) {
        val delivery = Delivery(ids.newId(), memoId, destinationId, ruleId = null, status = DeliveryStatus.PENDING)
        db.deliveryDao().insert(listOf(delivery.toEntity()))
        scheduler.schedule(delivery.id)
    }

    /** "送信" on the confirmation: the awaiting deliveries go out. */
    suspend fun confirm(memoId: String) {
        val awaiting = deliveriesWith(memoId, DeliveryStatus.AWAITING_CONFIRMATION)
        awaiting.forEach { db.deliveryDao().upsert(it.copy(status = DeliveryStatus.PENDING).toEntity()) }
        awaiting.forEach { scheduler.schedule(it.id) }
        notifier.clear(memoId)
    }

    /** "Inboxに残す": the awaiting deliveries are dropped; a memo left without deliveries is unprocessed. */
    suspend fun keepInInbox(memoId: String) {
        deliveriesWith(memoId, DeliveryStatus.AWAITING_CONFIRMATION).forEach { db.deliveryDao().delete(it.id) }
        notifier.clear(memoId)
    }

    /** "転送先を変える": the awaiting deliveries are replaced by one to the chosen destination. */
    suspend fun changeDestination(
        memoId: String,
        destinationId: String,
    ) {
        keepInInbox(memoId)
        route(memoId, destinationId)
    }

    /** A memo is editable while none of its deliveries is pending or sent (inbox spec, "メモの編集と削除"). */
    suspend fun canEdit(memoId: String): Boolean =
        db.deliveryDao().forMemo(memoId).none {
            it.status == DeliveryStatus.PENDING.name || it.status == DeliveryStatus.SENT.name
        }

    suspend fun updateBody(
        memoId: String,
        body: String,
    ): Boolean {
        if (!canEdit(memoId)) return false
        db.memoDao().updateBody(memoId, body, clock.nowMillis())
        return true
    }

    suspend fun removeAttachment(
        memoId: String,
        attachmentId: String,
    ): Boolean {
        if (!canEdit(memoId)) return false
        val attachment =
            db
                .memoDao()
                .getMemo(memoId)
                ?.attachments
                ?.find { it.id == attachmentId } ?: return false
        db.memoDao().deleteAttachment(attachment)
        db.memoDao().touch(memoId, clock.nowMillis())
        files.remove(attachment.path)
        return true
    }

    /**
     * Deletes the memo, its files, and any scheduled sends. A memo the server knows leaves a tombstone, so the next
     * sync deletes it there too; [fromSync] is true when the deletion came from the server and needs no tombstone.
     */
    suspend fun delete(
        memoId: String,
        fromSync: Boolean = false,
    ) {
        val details = db.memoDao().getMemo(memoId) ?: return
        llm?.scheduler?.cancel(memoId)
        x?.scheduler?.cancel(memoId)
        details.deliveries.forEach { scheduler.cancel(it.id) }
        deleteRows(details, leaveTombstone = !fromSync)
        details.attachments.forEach { files.remove(it.path) }
        notifier.clear(memoId)
    }

    private suspend fun deleteRows(
        details: MemoWithDetails,
        leaveTombstone: Boolean,
    ) = db.inTransaction {
        if (leaveTombstone && details.memo.syncedDigest != null) {
            db.syncDao().putTombstone(TombstoneEntity(details.memo.id, clock.nowMillis()))
        }
        db.memoDao().deleteMemo(details.memo.id)
    }

    /** Sends a failed delivery again with a fresh retry count (delivery spec, "手動の再送"). */
    suspend fun retry(deliveryId: String) {
        val delivery = db.deliveryDao().get(deliveryId)?.toModel() ?: return
        if (delivery.status != DeliveryStatus.FAILED) return
        db.deliveryDao().upsert(delivery.copy(status = DeliveryStatus.PENDING, attempts = 0, lastError = null).toEntity())
        scheduler.schedule(deliveryId)
    }

    /**
     * Takes archived memos past the retention period off the device (docs/android.md, "保持期間"). The server keeps
     * them: no tombstone is left, so only [delete] ever removes a memo there. While [syncing], a memo waits until the
     * server holds all of it, files included. Without sync the device has the only copy, and this deletes it.
     */
    suspend fun releaseArchived(
        retentionDays: Int,
        syncing: Boolean,
    ) {
        val cutoff = clock.nowMillis() - retentionDays.toLong() * DAY_MILLIS
        val names = db.destinationDao().all().associate { it.id to it.name }
        db.memoDao().archivedBefore(cutoff).filter { !syncing || it.isOnServer(names) }.forEach { details ->
            deleteRows(details, leaveTombstone = false)
            details.attachments.forEach { files.remove(it.path) }
        }
    }

    /** Whether the server has the memo as it is now; null when the memo is gone. */
    suspend fun isSynced(memoId: String): Boolean? {
        val details = db.memoDao().getMemo(memoId) ?: return null
        return details.matchesServer(db.destinationDao().all().associate { it.id to it.name })
    }

    /**
     * The memo became a task (docs/android.md, "ToDo にする"): sends waiting for a confirmation are dropped, the rules
     * no longer run on it, and it leaves the Inbox. Returns false when a send is waiting or failed: the memo then
     * stays, so the user still sees how the send ends.
     */
    suspend fun closeAsTask(memoId: String): Boolean {
        llm?.scheduler?.cancel(memoId)
        x?.scheduler?.cancel(memoId)
        keepInInbox(memoId)
        return db.inTransaction {
            val details = db.memoDao().getMemo(memoId) ?: return@inTransaction true
            db.memoDao().markEvaluated(memoId)
            if (details.deliveries.any { it.status != DeliveryStatus.SENT.name }) return@inTransaction false
            if (details.memo.archivedAt == null) db.memoDao().archive(memoId, clock.nowMillis())
            true
        }
    }

    private fun MemoWithDetails.isOnServer(destinationNames: Map<String, String>) =
        matchesServer(destinationNames) && attachments.all { it.remote }

    private fun MemoWithDetails.matchesServer(destinationNames: Map<String, String>) = toDto(destinationNames).digest() == memo.syncedDigest

    private suspend fun deliveriesWith(
        memoId: String,
        status: DeliveryStatus,
    ): List<Delivery> =
        db
            .deliveryDao()
            .forMemo(memoId)
            .map { it.toModel() }
            .filter { it.status == status }

    private companion object {
        const val DAY_MILLIS = 24L * 60 * 60 * 1000
    }
}
