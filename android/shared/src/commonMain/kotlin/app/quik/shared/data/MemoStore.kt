package app.quik.shared.data

import app.quik.shared.db.AttachmentEntity
import app.quik.shared.db.MemoEntity
import app.quik.shared.db.OutboxEntity
import app.quik.shared.db.OutboxKind
import app.quik.shared.db.QuikDatabase
import app.quik.shared.db.TaskEntity
import app.quik.shared.db.inTransaction
import app.quik.shared.inbox.Clock
import app.quik.shared.inbox.IdGenerator
import app.quik.shared.inbox.StoredFile
import app.quik.shared.model.EntryPoint
import app.quik.shared.task.splitTaskText
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlin.time.Instant

/**
 * What the user does to memos (docs/android.md, "メモ"). Each change goes to the copy on the device and to the outbox
 * together; [send] then sends it to the server at once, or it waits there while the server cannot be reached.
 */
class MemoStore(
    private val db: QuikDatabase,
    private val replicator: Replicator,
    private val clock: Clock,
    private val ids: IdGenerator,
    private val files: AttachmentFiles,
    /** Sends what waits in the outbox, without waiting for it. */
    private val send: () -> Unit,
    /** A new task id (a ULID). */
    private val newTaskId: () -> String,
) {
    /** Saves a memo and sends it. Returns the memo id. With [sendNow] false it waits until [finishCapture]. */
    suspend fun capture(
        body: String,
        entryPoint: EntryPoint,
        sourceApp: String?,
        files: List<StoredFile>,
        sendNow: Boolean = true,
    ): String {
        val now = clock.nowMillis()
        val memo = MemoEntity(ids.newId(), body, now, entryPoint.name, sourceApp, archivedAt = null, updatedAt = now)
        val attachments = files.map { AttachmentEntity(ids.newId(), memo.id, it.path, it.mimeType, it.fileName, it.sizeBytes) }
        replicator.enqueue(OutboxKind.CREATE_MEMO, memo.id) { db.memoDao().insertMemoWithAttachments(memo, attachments) }
        if (sendNow) send()
        return memo.id
    }

    /** Adds what the user wrote under shared content, then sends the memo. */
    suspend fun finishCapture(
        id: String,
        addition: String,
    ) {
        val text = addition.trim()
        if (text.isNotEmpty()) {
            val current = db.memoDao().getMemo(id)?.memo ?: return
            updateBody(id, if (current.body.isBlank()) text else current.body + "\n" + text, sendNow = false)
        }
        send()
    }

    suspend fun updateBody(
        id: String,
        body: String,
        sendNow: Boolean = true,
    ) {
        // A queued create or edit sends the body as it is when it goes out, so one is enough.
        val queued = db.outboxDao().all().any { it.targetId == id && !it.failed && it.kind in BODY_KINDS }
        if (queued) {
            db.memoDao().updateBody(id, body)
        } else {
            replicator.enqueue(OutboxKind.EDIT_MEMO, id) { db.memoDao().updateBody(id, body) }
        }
        if (sendNow) send()
    }

    suspend fun setArchived(
        id: String,
        archived: Boolean,
    ) {
        val payload = buildJsonObject { put("archived", archived) }.toString()
        replicator.enqueue(OutboxKind.ARCHIVE_MEMO, id, payload) {
            db.memoDao().setArchivedAt(id, if (archived) clock.nowMillis() else null)
        }
        send()
    }

    /** Deletes a memo here and on the server. A memo the server never got is only dropped here. */
    suspend fun delete(id: String) {
        val paths = db.memoDao().attachments(id).mapNotNull { it.path }
        db.inTransaction {
            val waiting = db.outboxDao().all().filter { it.targetId == id }
            val neverSent = waiting.any { it.kind == OutboxKind.CREATE_MEMO }
            waiting.forEach { db.outboxDao().delete(it.seq) }
            db.memoDao().deleteMemo(id)
            if (!neverSent) {
                db.outboxDao().insert(
                    OutboxEntity(kind = OutboxKind.DELETE_MEMO, targetId = id, payload = "", createdAt = clock.nowMillis()),
                )
            }
        }
        paths.forEach(files::remove)
        send()
    }

    suspend fun removeAttachment(
        memoId: String,
        attachmentId: String,
    ) {
        val attachment = db.memoDao().attachments(memoId).find { it.id == attachmentId } ?: return
        if (attachment.remote) {
            val payload = buildJsonObject { put("attachmentId", attachmentId) }.toString()
            replicator.enqueue(OutboxKind.REMOVE_ATTACHMENT, memoId, payload) { db.memoDao().deleteAttachment(attachmentId) }
        } else {
            // The server never got the file, so the memo is sent without it.
            db.memoDao().deleteAttachment(attachmentId)
        }
        attachment.path?.let(files::remove)
        send()
    }

    /**
     * Turns a memo into a task and archives the memo. The task shows in 今やる at once, with the id the server will
     * give it. [title] is needed only for a memo without text. Returns the task id, or null when the memo is gone.
     */
    suspend fun toTask(
        memoId: String,
        title: String? = null,
    ): String? {
        val memo = db.memoDao().getMemo(memoId)?.memo ?: return null
        val (taskTitle, taskMemo) =
            if (title != null) title to memo.body.trim().ifEmpty { null } else splitTaskText(memo.body) ?: return null
        val taskId = newTaskId()
        val now = clock.nowMillis()
        val payload =
            buildJsonObject {
                put("taskId", taskId)
                if (title != null) put("title", title)
            }.toString()
        replicator.enqueue(OutboxKind.MEMO_TO_TASK, memoId, payload) {
            db.memoDao().setArchivedAt(memoId, now)
            db.taskDao().upsert(
                TaskEntity(
                    id = taskId,
                    title = taskTitle,
                    memo = taskMemo,
                    status = "active",
                    hardDue = null,
                    softTarget = null,
                    tags = "",
                    createdAt = Instant.fromEpochMilliseconds(now).toString(),
                    sourceMemoId = memoId,
                ),
            )
        }
        send()
        return taskId
    }

    private companion object {
        val BODY_KINDS = setOf(OutboxKind.CREATE_MEMO, OutboxKind.EDIT_MEMO)
    }
}
