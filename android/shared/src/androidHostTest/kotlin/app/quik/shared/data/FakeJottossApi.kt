package app.quik.shared.data

import app.quik.shared.sync.ApiException
import app.quik.shared.sync.ApiFailure
import app.quik.shared.sync.AttachmentDto
import app.quik.shared.sync.JottossApi
import app.quik.shared.sync.MemoDto
import app.quik.shared.sync.MemoTask
import app.quik.shared.sync.SyncResponse
import app.quik.shared.sync.TaskMemo
import app.quik.shared.task.SearchAnswer
import app.quik.shared.task.Task
import app.quik.shared.task.TaskList
import app.quik.shared.task.TaskStatus
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive

/** The server in memory, as the app sees it through [JottossApi]. */
class FakeJottossApi : JottossApi {
    val memos = linkedMapOf<String, MemoDto>()
    private val revs = mutableMapOf<String, Long>()
    val tasks = linkedMapOf<String, Task>()
    val files = mutableMapOf<String, ByteArray>()
    private var rev = 0L
    var now = 5_000L

    /** Every call fails with this while it is set. */
    var failure: ApiFailure? = null

    /** Calls by name that the server refuses (4xx). */
    val refused = mutableSetOf<String>()
    val calls = mutableListOf<String>()

    /** What each patchTask was sent. */
    val patches = mutableListOf<JsonObject>()

    private fun enter(name: String) {
        calls += name
        failure?.let { throw ApiException(it, "失敗 ($it)") }
        if (name in refused) throw ApiException(ApiFailure.REFUSED, "受け付けません", 400)
    }

    fun put(memo: MemoDto) {
        memos[memo.id] = memo
        revs[memo.id] = ++rev
    }

    fun memo(
        id: String,
        body: String,
        tags: List<String> = emptyList(),
    ) = MemoDto(id, body, createdAt = 1, updatedAt = 1, entryPoint = "WEB", evaluated = true, tags = tags).also(::put)

    fun task(
        id: String,
        title: String,
        status: TaskStatus = TaskStatus.ACTIVE,
    ) = Task(id, title, status = status, createdAt = "2026-01-01T00:00:00Z").also { tasks[id] = it }

    private fun live(id: String) = memos[id]?.takeIf { it.deletedAt == null } ?: throw ApiException(ApiFailure.GONE, "ありません", 404)

    override suspend fun pull(cursor: Long): SyncResponse {
        enter("pull")
        return SyncResponse(rev, memos.values.filter { (revs[it.id] ?: 0) > cursor })
    }

    override suspend fun legacyPush(memos: List<MemoDto>) {
        enter("legacyPush")
        memos.forEach { incoming ->
            val current = this.memos[incoming.id]
            if (current == null || (current.deletedAt == null && incoming.updatedAt > current.updatedAt)) put(incoming)
        }
    }

    override suspend fun upload(
        attachmentId: String,
        memoId: String,
        fileName: String,
        mimeType: String,
        data: ByteArray,
    ): Boolean {
        enter("upload")
        val memo = memos[memoId]
        if (memo?.deletedAt != null) return false
        files[attachmentId] = data
        pendingAttachments.getOrPut(memoId) { mutableListOf() } +=
            AttachmentDto(attachmentId, mimeType, fileName, data.size.toLong(), stored = true)
        memo?.let { put(it.copy(attachments = it.attachments + pendingAttachments.getValue(memoId).last())) }
        return true
    }

    private val pendingAttachments = mutableMapOf<String, MutableList<AttachmentDto>>()

    override suspend fun download(attachmentId: String): ByteArray {
        enter("download")
        return files[attachmentId] ?: throw ApiException(ApiFailure.GONE, "ありません", 404)
    }

    override suspend fun createMemo(
        id: String,
        body: String,
        entryPoint: String,
        sourceApp: String?,
        createdAt: Long,
    ): MemoDto {
        enter("createMemo")
        memos[id]?.let { return it }
        val memo =
            MemoDto(
                id,
                body,
                createdAt = minOf(createdAt, now),
                updatedAt = now,
                entryPoint = entryPoint,
                sourceApp = sourceApp,
                evaluated = false,
                attachments = pendingAttachments[id].orEmpty(),
            )
        put(memo)
        return memo
    }

    override suspend fun editMemo(
        id: String,
        body: String?,
        archived: Boolean?,
    ): MemoDto {
        enter("editMemo")
        var memo = live(id)
        if (body != null) memo = memo.copy(body = body, updatedAt = now)
        if (archived != null) memo = memo.copy(archivedAt = if (archived) memo.archivedAt ?: now else null)
        put(memo)
        return memo
    }

    override suspend fun deleteMemo(id: String) {
        enter("deleteMemo")
        put(live(id).copy(deletedAt = now))
    }

    override suspend fun removeAttachment(
        memoId: String,
        attachmentId: String,
    ): MemoDto {
        enter("removeAttachment")
        val memo = live(memoId)
        return memo.copy(attachments = memo.attachments.filter { it.id != attachmentId }).also(::put)
    }

    override suspend fun memoToTask(
        memoId: String,
        taskId: String,
        title: String?,
    ): MemoTask {
        enter("memoToTask")
        val memo = live(memoId)
        put(memo.copy(archivedAt = memo.archivedAt ?: now))
        tasks.values.find { it.sourceMemoId == memoId }?.let { return MemoTask(it, created = false) }
        val task =
            Task(
                taskId,
                title ?: memo.body.lines().first(),
                status = TaskStatus.ACTIVE,
                createdAt = "2026-01-01T00:00:00Z",
                sourceMemoId = memoId,
            )
        tasks[taskId] = task
        return MemoTask(task, created = true)
    }

    override suspend fun today(): TaskList {
        enter("today")
        val (later, shown) = tasks.values.filter { it.status == TaskStatus.ACTIVE }.partition { it.showFrom != null }
        return TaskList(shown, tasks.values.count { it.status == TaskStatus.DORMANT }, later)
    }

    override suspend fun addTask(
        id: String,
        title: String,
        memo: String?,
    ): Task {
        enter("addTask")
        return tasks.getOrPut(id) { Task(id, title, memo, TaskStatus.ACTIVE, createdAt = "2026-01-01T00:00:00Z") }
    }

    override suspend fun patchTask(
        id: String,
        fields: JsonObject,
    ): Task {
        enter("patchTask")
        patches += fields
        var task = tasks[id] ?: throw ApiException(ApiFailure.GONE, "ありません", 404)
        fields["status"]?.jsonPrimitive?.contentOrNull?.let { status ->
            task =
                task.copy(status = TaskStatus.entries.first { it.name.lowercase() == status })
        }
        fields["title"]?.jsonPrimitive?.contentOrNull?.let { task = task.copy(title = it) }
        fields["show_from"]?.let { task = task.copy(showFrom = it.jsonPrimitive.contentOrNull) }
        tasks[id] = task
        return task
    }

    override suspend fun reviewPending(): Boolean {
        enter("reviewPending")
        return false
    }

    override suspend fun taskToMemo(id: String): TaskMemo {
        enter("taskToMemo")
        val task = tasks.remove(id) ?: throw ApiException(ApiFailure.GONE, "ありません", 404)
        task.sourceMemoId?.let { source ->
            val memo = live(source).copy(archivedAt = null).also(::put)
            return TaskMemo(memo, created = false)
        }
        return TaskMemo(memo("from-$id", task.title), created = true)
    }

    /** A week on, as the server does for a weekly rule; [undo] goes a week back. */
    override suspend fun skipTask(
        id: String,
        undo: Boolean,
    ): Task {
        enter("skipTask")
        val task = tasks[id] ?: throw ApiException(ApiFailure.GONE, "ありません", 404)
        if (task.recurrence == null) throw ApiException(ApiFailure.REFUSED, "繰り返しのタスクではないので、飛ばせない", 409)
        val day =
            java.time.LocalDate
                .parse(task.softTarget)
                .plusDays(if (undo) -7 else 7)
                .toString()
        return task.copy(softTarget = day, showFrom = day).also { tasks[id] = it }
    }

    override suspend fun search(query: String): SearchAnswer {
        enter("search")
        return SearchAnswer(tasks.values.filter { query in it.title }, memos.values.filter { it.deletedAt == null && query in it.body })
    }
}
