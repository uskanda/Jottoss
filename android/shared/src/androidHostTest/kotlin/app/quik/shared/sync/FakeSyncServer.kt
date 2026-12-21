package app.quik.shared.sync

/**
 * The sync server as the device sees it, following the same rules as `server/src/memos.ts`
 * (add-web-sync design.md, decision 3). The web* functions stand for what the user does in the web app.
 */
class FakeSyncServer : SyncApi {
    val memos = mutableMapOf<String, MemoDto>()
    val files = mutableMapOf<String, ByteArray>()
    val requests = mutableListOf<SyncRequest>()
    private val revs = mutableMapOf<String, Long>()
    private var rev = 0L

    /** When set, every call fails with this reason. */
    var failure: String? = null
    var now = 10_000L

    private fun check() {
        failure?.let { throw SyncException(it) }
    }

    private fun put(memo: MemoDto) {
        memos[memo.id] = memo
        revs[memo.id] = ++rev
    }

    override suspend fun sync(request: SyncRequest): SyncResponse {
        check()
        requests += request
        request.changes.forEach(::accept)
        return SyncResponse(rev, memos.values.filter { revs.getValue(it.id) > request.cursor }.sortedBy { revs.getValue(it.id) })
    }

    private fun accept(change: MemoDto) {
        val existing = memos[change.id]
        if (existing?.deletedAt != null) return
        if (change.deletedAt != null) {
            if (existing != null) tombstone(existing, change.deletedAt!!)
            return
        }
        if (existing == null || change.updatedAt >= existing.updatedAt) {
            existing?.attachments?.filter { old -> change.attachments.none { it.id == old.id } }?.forEach { files.remove(it.id) }
            put(change.copy(attachments = change.attachments.map { it.copy(stored = it.id in files) }))
        } else {
            put(existing.copy(evaluated = existing.evaluated || change.evaluated, deliveries = change.deliveries))
        }
    }

    private fun tombstone(
        memo: MemoDto,
        deletedAt: Long,
    ) {
        memo.attachments.forEach { files.remove(it.id) }
        put(memo.copy(body = "", updatedAt = deletedAt, deletedAt = deletedAt, attachments = emptyList(), deliveries = emptyList()))
    }

    override suspend fun upload(
        attachmentId: String,
        memoId: String,
        fileName: String,
        mimeType: String,
        data: ByteArray,
    ): Boolean {
        check()
        if (memos[memoId]?.deletedAt != null) return false
        files[attachmentId] = data
        return true
    }

    override suspend fun download(attachmentId: String): ByteArray {
        check()
        return files[attachmentId] ?: throw SyncException("添付がない")
    }

    fun webRecord(
        id: String,
        body: String,
        attachments: Map<String, ByteArray> = emptyMap(),
    ) {
        files += attachments
        put(
            MemoDto(
                id = id,
                body = body,
                createdAt = now,
                updatedAt = now,
                entryPoint = "WEB",
                evaluated = false,
                attachments =
                    attachments.map { (name, data) ->
                        AttachmentDto(name, "image/png", "$name.png", data.size.toLong(), stored = true)
                    },
            ),
        )
    }

    fun webEdit(
        id: String,
        body: String,
    ) = put(memos.getValue(id).copy(body = body, updatedAt = now))

    fun webDelete(id: String) = tombstone(memos.getValue(id), now)

    /** The memos the web app lists. */
    fun visible(): List<MemoDto> = memos.values.filter { it.deletedAt == null }
}
