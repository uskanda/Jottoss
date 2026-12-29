package app.quik.shared.data

import app.quik.shared.db.AttachmentEntity
import app.quik.shared.db.MemoEntity
import app.quik.shared.db.MemoWithDetails
import app.quik.shared.db.MetaKey
import app.quik.shared.db.OutboxEntity
import app.quik.shared.db.OutboxKind
import app.quik.shared.db.QuikDatabase
import app.quik.shared.db.SyncMetaEntity
import app.quik.shared.db.TaskEntity
import app.quik.shared.db.inTransaction
import app.quik.shared.inbox.Clock
import app.quik.shared.sync.ApiException
import app.quik.shared.sync.ApiFailure
import app.quik.shared.sync.AttachmentDto
import app.quik.shared.sync.JottossApi
import app.quik.shared.sync.MemoDto
import app.quik.shared.sync.SyncJson
import app.quik.shared.task.Recurrence
import app.quik.shared.task.Task
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** Reads and removes attachment files in the app's own storage. */
interface AttachmentFiles {
    /** Null when the file is gone. */
    fun read(path: String): ByteArray?

    fun remove(path: String)

    /** Moves a file the server now has into the cache folder, where the app finds it by [attachmentId]. */
    fun release(
        path: String,
        attachmentId: String,
    )
}

/** The task a change is about: a memo turned into a task names the task in its payload. */
fun OutboxEntity.taskId(): String =
    if (kind == OutboxKind.MEMO_TO_TASK) {
        SyncJson
            .parseToJsonElement(payload)
            .jsonObject["taskId"]
            ?.jsonPrimitive
            ?.content ?: targetId
    } else {
        targetId
    }

/** What the app shows about its exchange with the server. */
data class ReplicationStatus(
    /** When the copy on the device last matched the server. */
    val lastPullAt: Long?,
    /** Why the last exchange failed; null after one that worked. */
    val lastError: String?,
    /** The last exchange failed because the server could not be reached. */
    val offline: Boolean,
    /** Changes made here that the server has not taken yet. */
    val pending: List<OutboxEntity>,
) {
    val failed: List<OutboxEntity> get() = pending.filter { it.failed }
}

/** How a [Replicator.flush] ended. */
sealed interface FlushOutcome {
    data object NotConfigured : FlushOutcome

    /** Every change that could be sent was sent. Changes the server refused stay, marked failed. */
    data object Done : FlushOutcome

    /** Sending stopped at a change that may go through later, for example because the device is offline. */
    data class Stopped(
        val cause: ApiException,
    ) : FlushOutcome
}

/** Where the changes to some memos or tasks stand after a send ([Replicator.standing]). */
enum class Standing {
    /** The server has every change. */
    SENT,

    /** A change waits on the device, to be sent when the server can be reached. */
    WAITING,

    /** The server refused a change; it stays on the device, marked failed. */
    REFUSED,

    /** No server is set up, so the changes wait on the device. */
    NOT_CONFIGURED,

    /** Nothing waits, but none of them is on the device either: the server had deleted them while they were sent. */
    GONE,
}

/**
 * Keeps the device's copy of memos and tasks in line with the server, which holds them (docs/android.md,
 * "データの置き場所"). Changes made here go into the outbox first and are sent in order by [flush]; when the server
 * cannot be reached they wait there. [pull] brings the server's changes into the copy.
 */
class Replicator(
    private val db: QuikDatabase,
    private val files: AttachmentFiles,
    private val clock: Clock,
    /** The server to talk to; null while none is set up. */
    private val api: () -> JottossApi?,
) {
    private val mutex = Mutex()

    fun observeStatus(): Flow<ReplicationStatus> =
        combine(db.metaDao().observeAll(), db.outboxDao().observeAll()) { meta, outbox ->
            val values = meta.associate { it.name to it.value }
            ReplicationStatus(
                lastPullAt = values[MetaKey.LAST_PULL]?.toLongOrNull(),
                lastError = values[MetaKey.LAST_ERROR]?.ifEmpty { null },
                offline = values[MetaKey.OFFLINE] == "true",
                pending = outbox,
            )
        }

    /** Sends what waits, then reads the server's changes. */
    suspend fun refresh(): FlushOutcome {
        val outcome = flush()
        if (outcome == FlushOutcome.Done) pull()
        return outcome
    }

    /** Puts a change in the outbox. [apply] changes the copy in the same transaction, so the two never part. */
    suspend fun enqueue(
        kind: String,
        targetId: String,
        payload: String = "",
        apply: suspend () -> Unit = {},
    ) = db.inTransaction {
        apply()
        db.outboxDao().insert(OutboxEntity(kind = kind, targetId = targetId, payload = payload, createdAt = clock.nowMillis()))
    }

    /** Where the changes to [targetIds] stand: what is left of them in the outbox, and whether a server is set up. */
    suspend fun standing(targetIds: Collection<String>): Standing {
        val left = db.outboxDao().all().filter { it.targetId in targetIds }
        return when {
            left.isEmpty() && targetIds.none { db.memoDao().getMemo(it) != null || db.taskDao().get(it) != null } -> Standing.GONE
            left.isEmpty() -> Standing.SENT
            left.any { it.failed } -> Standing.REFUSED
            api() == null -> Standing.NOT_CONFIGURED
            else -> Standing.WAITING
        }
    }

    /** Sends the changes in the outbox in order, until one fails in a way that may pass later. */
    suspend fun flush(): FlushOutcome =
        mutex.withLock {
            val server = api() ?: return FlushOutcome.NotConfigured
            val blocked = mutableSetOf<String>()
            var stopped: ApiException? = null
            val entries = db.outboxDao().all()
            var index = 0
            while (index < entries.size) {
                val entry = entries[index]
                if (entry.failed || entry.targetId in blocked) {
                    blocked += entry.blockKeys()
                    index++
                    continue
                }
                if (entry.kind in LEGACY_KINDS) {
                    val batch = entries.drop(index).takeWhile { it.kind in LEGACY_KINDS && !it.failed }.take(LEGACY_BATCH)
                    val error = attempt(batch) { pushLegacy(server, batch) }
                    if (error != null) {
                        stopped = error
                        break
                    }
                    index += batch.size
                    continue
                }
                val error = attempt(listOf(entry)) { perform(server, entry) }
                if (error != null) {
                    if (error.failure.transient) {
                        stopped = error
                        break
                    }
                    blocked += entry.blockKeys()
                }
                index++
            }
            putMeta(MetaKey.LAST_ERROR, stopped?.message.orEmpty())
            putMeta(MetaKey.OFFLINE, (stopped?.failure == ApiFailure.OFFLINE).toString())
            stopped?.let { FlushOutcome.Stopped(it) } ?: FlushOutcome.Done
        }

    /**
     * Runs one send. Returns null when the entries are done with: sent, or not needed any more. A refusal that will not
     * pass later marks them failed and is returned; so is a failure that may pass later, which leaves them waiting.
     */
    private suspend fun attempt(
        entries: List<OutboxEntity>,
        send: suspend () -> Unit,
    ): ApiException? =
        try {
            send()
            null
        } catch (e: ApiException) {
            val message = e.message ?: "送れませんでした。"
            if (e.failure.transient) {
                entries.forEach { db.outboxDao().recordAttempt(it.seq, message) }
            } else {
                entries.forEach { db.outboxDao().markFailed(it.seq, message) }
            }
            e
        }

    private suspend fun perform(
        server: JottossApi,
        entry: OutboxEntity,
    ) {
        val id = entry.targetId
        when (entry.kind) {
            OutboxKind.CREATE_MEMO -> {
                if (!upload(server, db.memoDao().getMemo(id) ?: return done(entry))) return done(entry) { removeLocalMemo(id) }
                val local = db.memoDao().getMemo(id) ?: return done(entry)
                if (local.attachments.any { !it.remote }) {
                    // The memo API takes no attachment without its file. The old sync records one that stays on the
                    // device, such as a file over the size limit, so a memo of only that file is not refused.
                    server.legacyPush(listOf(local.toLegacyDto()))
                    return done(entry)
                }
                val memo = local.memo
                val answer = server.createMemo(id, memo.body, memo.entryPoint, memo.sourceApp, memo.createdAt)
                done(entry) { followUp(entry, memo.body, answer) }
            }
            OutboxKind.EDIT_MEMO -> {
                val body =
                    db
                        .memoDao()
                        .getMemo(id)
                        ?.memo
                        ?.body ?: return done(entry)
                val answer = goneIsLocalDelete(entry) { server.editMemo(id, body = body) } ?: return
                done(entry) { followUp(entry, body, answer) }
            }
            OutboxKind.ARCHIVE_MEMO -> {
                val archived = payload(entry)["archived"]?.jsonPrimitive?.booleanOrNull ?: true
                val answer = goneIsLocalDelete(entry) { server.editMemo(id, archived = archived) } ?: return
                done(entry) { applyIfSettled(answer) }
            }
            OutboxKind.DELETE_MEMO -> {
                try {
                    server.deleteMemo(id)
                } catch (e: ApiException) {
                    if (e.failure != ApiFailure.GONE) throw e
                }
                done(entry)
            }
            OutboxKind.REMOVE_ATTACHMENT -> {
                val attachmentId = payload(entry).getValue("attachmentId").jsonPrimitive.content
                val answer =
                    try {
                        server.removeAttachment(id, attachmentId)
                    } catch (e: ApiException) {
                        if (e.failure != ApiFailure.GONE) throw e
                        null
                    }
                done(entry) { answer?.let { applyIfSettled(it) } }
            }
            OutboxKind.MEMO_TO_TASK -> {
                val fields = payload(entry)
                val taskId = fields.getValue("taskId").jsonPrimitive.content
                val title = fields["title"]?.jsonPrimitive?.content
                val made = server.memoToTask(id, taskId, title)
                done(entry) {
                    // The memo already had a task: the one made here stands for nothing on the server, and the changes
                    // made to it go to that task.
                    if (made.task.id != taskId) {
                        db.taskDao().delete(taskId)
                        db.outboxDao().retarget(taskId, made.task.id)
                    }
                    applyTaskIfSettled(made.task)
                }
            }
            OutboxKind.CREATE_TASK -> {
                val fields = payload(entry)
                val task =
                    server.addTask(
                        id,
                        fields.getValue("title").jsonPrimitive.content,
                        fields["memo"]?.jsonPrimitive?.takeIf { it.isString }?.content,
                    )
                done(entry) { applyTaskIfSettled(task) }
            }
            OutboxKind.PATCH_TASK -> {
                val task =
                    try {
                        server.patchTask(id, payload(entry))
                    } catch (e: ApiException) {
                        if (e.failure != ApiFailure.GONE) throw e
                        return done(entry) { db.taskDao().delete(id) }
                    }
                done(entry) { applyTaskIfSettled(task) }
            }
            else -> done(entry)
        }
    }

    /** Takes the entry out of the outbox and runs [then] in the same transaction. */
    private suspend fun done(
        entry: OutboxEntity,
        then: suspend () -> Unit = {},
    ) = db.inTransaction {
        db.outboxDao().delete(entry.seq)
        then()
    }

    /** A memo the server no longer has is gone here too; the change to it is not needed any more. */
    private suspend fun goneIsLocalDelete(
        entry: OutboxEntity,
        call: suspend () -> MemoDto,
    ): MemoDto? =
        try {
            call()
        } catch (e: ApiException) {
            if (e.failure != ApiFailure.GONE) throw e
            done(entry) { removeLocalMemo(entry.targetId) }
            null
        }

    /** After the server took [sentBody], an edit made meanwhile goes out next; otherwise the server's answer is the copy. */
    private suspend fun followUp(
        entry: OutboxEntity,
        sentBody: String,
        answer: MemoDto,
    ) {
        val current =
            db
                .memoDao()
                .getMemo(entry.targetId)
                ?.memo
                ?.body
        if (current != null && current != sentBody && db.outboxDao().countFor(entry.targetId) == 0) {
            db.outboxDao().insert(
                OutboxEntity(kind = OutboxKind.EDIT_MEMO, targetId = entry.targetId, payload = "", createdAt = clock.nowMillis()),
            )
        }
        applyIfSettled(answer)
    }

    /** Sends the files of a memo the server does not have yet. False when the server deleted the memo meanwhile. */
    private suspend fun upload(
        server: JottossApi,
        details: MemoWithDetails,
    ): Boolean {
        details.attachments.filter { !it.remote && it.sizeBytes <= MAX_ATTACHMENT_BYTES }.forEach { attachment ->
            val path = attachment.path ?: return@forEach
            val data = files.read(path) ?: return@forEach
            if (!server.upload(attachment.id, details.memo.id, attachment.fileName, attachment.mimeType, data)) return false
            db.memoDao().markAttachmentUploaded(attachment.id)
            files.release(path, attachment.id)
        }
        return true
    }

    /** Sends memos of the version 2 app with the old sync. The server keeps whichever side changed last. */
    private suspend fun pushLegacy(
        server: JottossApi,
        batch: List<OutboxEntity>,
    ) {
        val memos = batch.filter { it.kind == OutboxKind.LEGACY_PUSH }.mapNotNull { db.memoDao().getMemo(it.targetId) }
        memos.forEach { upload(server, it) }
        val sent = memos.mapNotNull { db.memoDao().getMemo(it.memo.id) }.map { it.toLegacyDto() }
        val deleted = batch.filter { it.kind == OutboxKind.LEGACY_DELETE }.map { deletedDto(it.targetId, it.createdAt) }
        server.legacyPush(sent + deleted)
        db.inTransaction { batch.forEach { db.outboxDao().delete(it.seq) } }
    }

    /** Brings the server's changes into the copy. Memos and tasks with changes waiting here keep the device's side. */
    suspend fun pull() =
        mutex.withLock {
            val server = api() ?: return@withLock
            try {
                val cursor = db.metaDao().get(MetaKey.CURSOR)?.toLongOrNull() ?: 0
                val answer = server.pull(cursor)
                val waiting = db.outboxDao().targets().toSet()
                db.inTransaction {
                    answer.changes.filter { it.id !in waiting }.forEach { applyServerMemo(it) }
                    putMeta(MetaKey.CURSOR, answer.cursor.toString())
                }
                // A refused change waits for the user in 設定 and does not hold the list back.
                if (db.outboxDao().all().none { it.kind in TASK_KINDS && !it.failed }) {
                    val list = server.today()
                    db.taskDao().replaceAll((list.tasks + list.upcoming).distinctBy { it.id }.map { it.toEntity() })
                    putMeta(MetaKey.DORMANT_COUNT, list.dormantCount.toString())
                    // The band is an extra: the list stays usable when only this call fails.
                    val pending =
                        try {
                            server.reviewPending()
                        } catch (_: ApiException) {
                            false
                        }
                    putMeta(MetaKey.REVIEW_PENDING, pending.toString())
                }
                putMeta(MetaKey.LAST_PULL, clock.nowMillis().toString())
                putMeta(MetaKey.LAST_ERROR, "")
                putMeta(MetaKey.OFFLINE, "false")
            } catch (e: ApiException) {
                putMeta(MetaKey.LAST_ERROR, e.message.orEmpty())
                putMeta(MetaKey.OFFLINE, (e.failure == ApiFailure.OFFLINE).toString())
            }
        }

    /** Sends a refused change again, for example after the server was updated. */
    suspend fun retry(seq: Long): FlushOutcome {
        db.outboxDao().clearFailed(seq)
        return refresh()
    }

    /**
     * Drops a change the server will not take. The copy goes back to what the server has: a memo the server never got
     * is removed, and the next pull reads every memo again.
     */
    suspend fun discard(seq: Long): FlushOutcome {
        mutex.withLock {
            val entry = db.outboxDao().get(seq) ?: return@withLock
            db.inTransaction {
                db.outboxDao().delete(seq)
                if (db.outboxDao().countFor(entry.targetId) == 0) {
                    if (entry.kind in NEVER_SENT_KINDS) removeLocalMemo(entry.targetId)
                    putMeta(MetaKey.CURSOR, "0")
                }
            }
        }
        return refresh()
    }

    /** Forgets the copy and the changes waiting, for a server the app no longer talks to. */
    suspend fun forget() =
        mutex.withLock {
            val paths = db.memoDao().localPaths()
            db.inTransaction {
                db.outboxDao().deleteAll()
                db.metaDao().clear()
                db.taskDao().deleteAll()
                db.memoDao().deleteAll()
            }
            paths.forEach(files::remove)
        }

    private suspend fun applyIfSettled(answer: MemoDto) {
        if (db.outboxDao().countFor(answer.id) == 0) applyServerMemo(answer)
    }

    private suspend fun applyTaskIfSettled(task: Task) {
        if (db.outboxDao().countFor(task.id) > 0) return
        if (task.status.name == "ACTIVE") db.taskDao().upsert(task.toEntity()) else db.taskDao().delete(task.id)
    }

    /** Makes the copy of a memo what the server says it is. Files kept here stay when the server has them too. */
    suspend fun applyServerMemo(remote: MemoDto) {
        if (remote.deletedAt != null) {
            removeLocalMemo(remote.id)
            return
        }
        val local = db.memoDao().attachments(remote.id).associateBy { it.id }
        val kept = remote.attachments.map { it.id }.toSet()
        // A file the server took and then dropped is gone; one never sent (over the size limit) stays here only.
        val dropped = local.values.filter { it.remote && it.id !in kept }
        db.memoDao().upsertMemo(
            MemoEntity(
                id = remote.id,
                body = remote.body,
                createdAt = remote.createdAt,
                entryPoint = remote.entryPoint,
                sourceApp = remote.sourceApp,
                archivedAt = remote.archivedAt,
                updatedAt = remote.updatedAt,
                tags = remote.tags.joinToString("\n"),
            ),
        )
        dropped.forEach { db.memoDao().deleteAttachment(it.id) }
        db.memoDao().insertAttachments(remote.attachments.map { it.toEntity(remote.id, local[it.id]?.path) })
        dropped.mapNotNull { it.path }.forEach(files::remove)
    }

    private suspend fun removeLocalMemo(id: String) {
        val paths = db.memoDao().attachments(id).mapNotNull { it.path }
        db.memoDao().deleteMemo(id)
        paths.forEach(files::remove)
    }

    private suspend fun putMeta(
        name: String,
        value: String,
    ) = db.metaDao().put(SyncMetaEntity(name, value))

    companion object {
        /** Larger files are not sent; they stay on the device only. */
        const val MAX_ATTACHMENT_BYTES = 25L * 1024 * 1024

        /** The server takes a few hundred milliseconds a memo, so one request of the one-time push carries this many. */
        const val LEGACY_BATCH = 20

        /** A memo whose change of these kinds is dropped may be on the device only; a full pull brings it back if not. */
        private val NEVER_SENT_KINDS = setOf(OutboxKind.CREATE_MEMO, OutboxKind.LEGACY_PUSH)

        private val TASK_KINDS = setOf(OutboxKind.CREATE_TASK, OutboxKind.PATCH_TASK, OutboxKind.MEMO_TO_TASK)

        private val LEGACY_KINDS = setOf(OutboxKind.LEGACY_PUSH, OutboxKind.LEGACY_DELETE)

        /** What a change that is not sent holds back: its own item, and the task that a memo would become. */
        private fun OutboxEntity.blockKeys(): Set<String> = setOf(targetId, taskId())

        /** The old sync's form of a deletion. The server keeps the memo when it changed there after [deletedAt]. */
        private fun deletedDto(
            id: String,
            deletedAt: Long,
        ) = MemoDto(
            id = id,
            body = "",
            createdAt = deletedAt,
            updatedAt = deletedAt,
            entryPoint = "APP",
            sourceApp = null,
            evaluated = true,
            archivedAt = null,
            deletedAt = deletedAt,
            attachments = emptyList(),
        )

        private fun payload(entry: OutboxEntity): JsonObject =
            if (entry.payload.isEmpty()) JsonObject(emptyMap()) else SyncJson.parseToJsonElement(entry.payload).jsonObject

        private fun AttachmentDto.toEntity(
            memoId: String,
            path: String?,
        ) = AttachmentEntity(id, memoId, path, mimeType, fileName, sizeBytes, remote = stored)

        private fun MemoWithDetails.toLegacyDto() =
            MemoDto(
                id = memo.id,
                body = memo.body,
                createdAt = memo.createdAt,
                updatedAt = memo.updatedAt,
                entryPoint = memo.entryPoint,
                sourceApp = memo.sourceApp,
                evaluated = true,
                archivedAt = memo.archivedAt,
                attachments =
                    attachments.sortedBy { it.id }.map {
                        AttachmentDto(
                            it.id,
                            it.mimeType,
                            it.fileName,
                            it.sizeBytes,
                            it.remote,
                        )
                    },
            )
    }
}

fun Task.toEntity() =
    TaskEntity(
        id = id,
        title = title,
        memo = memo,
        status =
            SyncJson
                .encodeToJsonElement(
                    app.quik.shared.task.TaskStatus
                        .serializer(),
                    status,
                ).jsonPrimitive.content,
        hardDue = hardDue,
        softTarget = softTarget,
        tags = tags.joinToString("\n"),
        createdAt = createdAt,
        sourceMemoId = sourceMemoId,
        recurrenceLabel = recurrenceLabel,
        recurrence = recurrence?.let { SyncJson.encodeToString(Recurrence.serializer(), it) },
        showFrom = showFrom,
    )

fun TaskEntity.toTask() =
    Task(
        id = id,
        title = title,
        memo = memo,
        status =
            SyncJson.decodeFromString(
                app.quik.shared.task.TaskStatus
                    .serializer(),
                "\"$status\"",
            ),
        hardDue = hardDue,
        softTarget = softTarget,
        tags = tags.split('\n').filter { it.isNotEmpty() },
        createdAt = createdAt,
        sourceMemoId = sourceMemoId,
        recurrenceLabel = recurrenceLabel,
        recurrence = recurrence?.let { SyncJson.decodeFromString(Recurrence.serializer(), it) },
        showFrom = showFrom,
    )
