package app.quik.shared.sync

import app.quik.shared.db.AttachmentEntity
import app.quik.shared.db.MemoEntity
import app.quik.shared.db.MemoWithDetails
import app.quik.shared.db.QuikDatabase
import app.quik.shared.db.SyncMetaEntity
import app.quik.shared.db.inTransaction
import app.quik.shared.inbox.Clock
import app.quik.shared.inbox.InboxService
import app.quik.shared.model.EntryPoint
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** Reads and writes attachment files in the app's own storage. */
interface AttachmentFiles {
    /** Null when the file is gone. */
    fun read(path: String): ByteArray?

    /** Saves a file received from the server and returns its path. */
    fun write(
        fileName: String,
        data: ByteArray,
    ): String

    fun remove(path: String)
}

sealed interface SyncOutcome {
    /** Sync is not set up; nothing was sent. */
    data object NotConfigured : SyncOutcome

    data object Success : SyncOutcome

    data class Failed(
        val reason: String,
        val offline: Boolean = false,
    ) : SyncOutcome
}

/** What the settings screen shows about sync (app-settings spec, "同期の状態の表示"). */
data class SyncStatus(
    val lastSuccessAtMillis: Long?,
    val lastError: String?,
)

/**
 * Brings the device's memos and the server's in line (sync spec; add-web-sync design.md, decision 5).
 *
 * The device finds what to send by comparing a digest of each memo with the digest stored at the last sync, so a
 * change is noticed whichever code path made it.
 */
class SyncEngine(
    private val db: QuikDatabase,
    private val inbox: InboxService,
    private val files: AttachmentFiles,
    private val clock: Clock,
    /** The server to talk to; null while sync is not set up. */
    private val api: () -> SyncApi?,
) {
    private val mutex = Mutex()

    fun observeStatus(): Flow<SyncStatus> =
        db.syncDao().observeMeta().map { rows ->
            val values = rows.associate { it.name to it.value }
            SyncStatus(values[META_LAST_SUCCESS]?.toLongOrNull(), values[META_LAST_ERROR]?.ifEmpty { null })
        }

    /** Forgets everything remembered about the server, so a later setup sends every memo again. */
    suspend fun reset() =
        mutex.withLock {
            db.inTransaction {
                db.syncDao().clearMeta()
                db.syncDao().clearTombstones()
                db.syncDao().forgetSyncedDigests()
                db.syncDao().forgetRemoteAttachments()
            }
        }

    suspend fun run(): SyncOutcome =
        mutex.withLock {
            val server = api() ?: return SyncOutcome.NotConfigured
            try {
                // Further passes send the rest of a large first sync, and the device's content when a late edit from the
                // web was refused.
                var passes = 1
                while (pass(server) && passes < MAX_PASSES) passes++
                putMeta(META_LAST_SUCCESS, clock.nowMillis().toString())
                putMeta(META_LAST_ERROR, "")
                SyncOutcome.Success
            } catch (e: SyncException) {
                val reason = e.message ?: "同期に失敗しました。"
                putMeta(META_LAST_ERROR, reason)
                SyncOutcome.Failed(reason, e.offline)
            }
        }

    /**
     * One round trip with at most [MAX_CHANGES_PER_REQUEST] memos, so that the server answers before the time limit
     * even on the first sync of many memos. Returns true when the device has more to send right away.
     */
    private suspend fun pass(server: SyncApi): Boolean {
        uploadAttachments(server)

        val names = db.destinationDao().all().associate { it.id to it.name }
        val pending =
            db
                .memoDao()
                .allMemos()
                .map { it to it.toDto(names) }
                .filter { (details, dto) -> dto.digest() != details.memo.syncedDigest }
        val outgoing = pending.take(MAX_CHANGES_PER_REQUEST).map { it.second }
        val tombstones = db.syncDao().tombstones()
        val deletions =
            tombstones.map {
                MemoDto(
                    it.memoId,
                    "",
                    0,
                    it.deletedAt,
                    EntryPoint.APP.name,
                    evaluated = true,
                    deletedAt = it.deletedAt,
                )
            }
        val cursor = db.syncDao().meta(META_CURSOR)?.toLongOrNull() ?: 0

        val response = server.sync(SyncRequest(cursor, outgoing + deletions))

        outgoing.forEach { db.memoDao().setSyncedDigest(it.id, it.digest()) }
        tombstones.forEach { db.syncDao().deleteTombstone(it.memoId) }
        var sendAgain = pending.size > outgoing.size
        response.changes.forEach { change -> if (applyRemote(server, change, names)) sendAgain = true }
        putMeta(META_CURSOR, response.cursor.toString())
        return sendAgain
    }

    /** Sends the files the server does not have yet. Files over the limit stay on the device. */
    private suspend fun uploadAttachments(server: SyncApi) {
        db.memoDao().allMemos().forEach { details ->
            details.attachments.filter { !it.remote && it.sizeBytes <= MAX_ATTACHMENT_BYTES }.forEach { attachment ->
                val data = files.read(attachment.path) ?: return@forEach
                if (server.upload(attachment.id, details.memo.id, attachment.fileName, attachment.mimeType, data)) {
                    db.memoDao().markAttachmentRemote(attachment.id)
                }
            }
        }
    }

    /** Takes one memo from the server. Returns true when the device kept its own content and must send it again. */
    private suspend fun applyRemote(
        server: SyncApi,
        remote: MemoDto,
        names: Map<String, String>,
    ): Boolean {
        val local = db.memoDao().getMemo(remote.id)
        if (remote.deletedAt != null) {
            if (local != null) inbox.delete(remote.id, fromSync = true)
            db.syncDao().deleteTombstone(remote.id)
            return false
        }
        if (local == null) {
            // Deleted here while the request was under way: the tombstone goes out with the next sync.
            if (db.syncDao().tombstones().any { it.memoId == remote.id }) return false
            insertRemote(server, remote, names)
            return false
        }
        if (remote.updatedAt <= local.memo.effectiveUpdatedAt()) return false
        if (!inbox.canEdit(remote.id)) {
            // The send has begun: the edit from the web is dropped and the device's content goes back (sync spec).
            db.memoDao().touch(remote.id, maxOf(clock.nowMillis(), remote.updatedAt + 1))
            return true
        }
        val kept = remote.attachments.map { it.id }.toSet()
        val dropped = local.attachments.filter { it.id !in kept }
        val added = download(server, remote, known = local.attachments.map { it.id }.toSet())
        db.inTransaction {
            db.memoDao().updateBody(remote.id, remote.body, remote.updatedAt)
            dropped.forEach { db.memoDao().deleteAttachment(it) }
            if (added.isNotEmpty()) db.memoDao().insertAttachments(added)
        }
        dropped.forEach { files.remove(it.path) }
        rememberAsSynced(remote.id, names)
        return false
    }

    private suspend fun insertRemote(
        server: SyncApi,
        remote: MemoDto,
        names: Map<String, String>,
    ) {
        // Files first: a memo must not be evaluated before its attachments are here.
        val attachments = download(server, remote, known = emptySet())
        val entryPoint = EntryPoint.entries.find { it.name == remote.entryPoint } ?: EntryPoint.WEB
        db.memoDao().insertMemoWithAttachments(
            MemoEntity(
                id = remote.id,
                body = remote.body,
                createdAt = remote.createdAt,
                entryPoint = entryPoint.name,
                sourceApp = remote.sourceApp,
                evaluated = remote.evaluated,
                archivedAt = remote.archivedAt,
                updatedAt = remote.updatedAt,
            ),
            attachments,
        )
        rememberAsSynced(remote.id, names)
        if (!remote.evaluated) inbox.evaluate(remote.id)
    }

    /** Fetches the files of [remote] that the device does not have. Files the server never stored are left out. */
    private suspend fun download(
        server: SyncApi,
        remote: MemoDto,
        known: Set<String>,
    ): List<AttachmentEntity> {
        val saved = mutableListOf<AttachmentEntity>()
        try {
            remote.attachments.filter { it.stored && it.id !in known }.forEach { attachment ->
                val data = server.download(attachment.id)
                val path = files.write(attachment.fileName, data)
                saved +=
                    AttachmentEntity(
                        attachment.id,
                        remote.id,
                        path,
                        attachment.mimeType,
                        attachment.fileName,
                        data.size.toLong(),
                        remote = true,
                    )
            }
        } catch (e: Exception) {
            saved.forEach { files.remove(it.path) }
            if (e is CancellationException || e is SyncException) throw e
            throw SyncException("添付を保存できませんでした（${e.message ?: e::class.simpleName}）。")
        }
        return saved
    }

    /** Records that the memo as it is now matches the server, so it is not sent back. */
    private suspend fun rememberAsSynced(
        memoId: String,
        names: Map<String, String>,
    ) {
        val current = db.memoDao().getMemo(memoId) ?: return
        db.memoDao().setSyncedDigest(memoId, current.toDto(names).digest())
    }

    private suspend fun putMeta(
        name: String,
        value: String,
    ) = db.syncDao().putMeta(SyncMetaEntity(name, value))

    companion object {
        /** Larger files are not sent (sync spec, "添付の大きさの上限"). */
        const val MAX_ATTACHMENT_BYTES = 25L * 1024 * 1024

        /** The server takes a few hundred milliseconds a memo, so one request carries this many at most. */
        const val MAX_CHANGES_PER_REQUEST = 20

        /** Bounds one sync: 50 requests carry 1,000 memos. What is left goes out with the next sync. */
        private const val MAX_PASSES = 50
        private const val META_CURSOR = "cursor"
        private const val META_LAST_SUCCESS = "lastSuccessAt"
        private const val META_LAST_ERROR = "lastError"
        private const val DELETED_DESTINATION = "削除した転送先"

        private fun MemoEntity.effectiveUpdatedAt() = maxOf(createdAt, updatedAt)

        internal fun MemoWithDetails.toDto(destinationNames: Map<String, String>) =
            MemoDto(
                id = memo.id,
                body = memo.body,
                createdAt = memo.createdAt,
                updatedAt = memo.effectiveUpdatedAt(),
                entryPoint = memo.entryPoint,
                sourceApp = memo.sourceApp,
                evaluated = memo.evaluated,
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
                deliveries =
                    deliveries.sortedBy { it.id }.map {
                        DeliveryDto(it.id, destinationNames[it.destinationId] ?: DELETED_DESTINATION, it.status, it.lastError, it.sentAt)
                    },
            )
    }
}
