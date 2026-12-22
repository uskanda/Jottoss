package app.quik.shared.task

import app.quik.shared.sync.BlobFile

/** The Jottoss server as the app sees it, with the rules of `src/app.ts` that the tests need. */
class FakeTaskApi : TaskApi {
    val tasks = linkedMapOf<String, Task>()

    /** Memo id to its text; what the server got from a sync. */
    val memos = mutableMapOf<String, String>()
    private val fromMemos = mutableMapOf<String, String>()
    var pending = false
    var pendingFails = false
    var failure: TaskFailure? = null

    /** Runs inside [today], after the list was read and before it is answered. */
    var whileReading: suspend () -> Unit = {}

    /** The task is made, but the answer does not arrive. */
    var loseAnswers = false
    var found = SearchAnswer(emptyList(), emptyList())

    private fun check() {
        failure?.let { throw TaskException(it, "失敗: $it") }
    }

    fun put(
        id: String,
        title: String = id,
        status: TaskStatus = TaskStatus.ACTIVE,
        memo: String? = null,
    ) = Task(id, title, memo, status, createdAt = "2026-12-21T00:00:00.000Z").also { tasks[id] = it }

    override suspend fun today(): TaskList {
        check()
        val list =
            TaskList(
                tasks.values.filter { it.status == TaskStatus.ACTIVE }.reversed(),
                tasks.values.count { it.status == TaskStatus.DORMANT },
            )
        whileReading()
        return list
    }

    override suspend fun add(
        id: String,
        title: String,
        memo: String?,
    ): Task {
        check()
        val task = tasks[id] ?: put(id, title, memo = memo)
        if (loseAnswers) throw TaskException(TaskFailure.OFFLINE, "応答が届かない")
        return task
    }

    override suspend fun move(
        id: String,
        status: TaskStatus,
    ): Task {
        check()
        return tasks.getValue(id).copy(status = status).also { tasks[id] = it }
    }

    override suspend fun edit(
        id: String,
        edit: TaskEdit,
    ): Task {
        check()
        return tasks
            .getValue(id)
            .copy(title = edit.title, memo = edit.memo, hardDue = edit.hardDue, softTarget = edit.softTarget)
            .also { tasks[id] = it }
    }

    override suspend fun reviewPending(): Boolean {
        check()
        if (pendingFails) throw TaskException(TaskFailure.SERVER, "失敗")
        return pending
    }

    override suspend fun fromMemo(
        memoId: String,
        title: String?,
    ): MemoTask {
        check()
        val body = memos[memoId] ?: throw TaskException(TaskFailure.SERVER, "メモがない")
        fromMemos[memoId]?.let { return MemoTask(tasks.getValue(it), created = false) }
        val name = title ?: body.lines().first().ifBlank { throw TaskException(TaskFailure.SERVER, "本文の無いメモは、title を指定する") }
        return MemoTask(put("task-of-$memoId", name), created = true).also { fromMemos[memoId] = it.task.id }
    }

    override suspend fun toMemo(id: String): TaskMemo {
        check()
        val task = tasks.remove(id) ?: throw TaskException(TaskFailure.SERVER, "タスクがない")
        fromMemos.entries.firstOrNull { it.value == id }?.let { made ->
            fromMemos.remove(made.key)
            return TaskMemo(made.key, created = false)
        }
        val memoId = "memo-of-$id"
        memos[memoId] = task.title
        return TaskMemo(memoId, created = true)
    }

    override suspend fun search(query: String): SearchAnswer {
        check()
        return found
    }
}

class MemoryFile : BlobFile {
    var data: ByteArray? = null

    override fun read() = data

    override fun write(data: ByteArray) {
        this.data = data
    }

    override fun delete() {
        data = null
    }
}
