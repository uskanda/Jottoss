package app.quik.shared.task

import app.quik.shared.inbox.Clock
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

data class TodayState(
    /** Null until a list was read, from the server or from the device. */
    val tasks: List<Task>? = null,
    val dormantCount: Int = 0,
    val reviewPending: Boolean = false,
    /** When the list on the screen was read from the server. */
    val readAt: Long? = null,
    val loading: Boolean = false,
    /** Tasks a call is under way for; they cannot be pressed again. */
    val busy: Set<String> = emptySet(),
    /** Why the last call failed; null after one that worked. */
    val failure: TaskException? = null,
) {
    val offline: Boolean get() = failure?.failure == TaskFailure.OFFLINE
}

/** The list of 今やる and what the user does to it (docs/android.md, "今やる"). */
class TodayStore(
    private val api: TaskApi,
    private val cache: TaskCache,
    private val clock: Clock,
    private val newId: () -> String,
) {
    private val mutable = MutableStateFlow(TodayState())
    val state: StateFlow<TodayState> = mutable.asStateFlow()

    /** Guards [changes] and what is written together with it, never a call to the server. */
    private val lock = Mutex()

    /** Counts the user's changes, so a list read before one does not bring the old state back. */
    private var changes = 0

    /** The last title that could not be sent, with its id: sending it again must not make a second task. */
    private var unsent: Pair<String, String>? = null

    /** Reads the list again. Shows the list on the device until the server answers, and keeps it when it does not. */
    suspend fun refresh() {
        mutable.update { it.copy(loading = true) }
        if (state.value.tasks == null) {
            cache.today()?.let { saved -> show(saved.list, saved.savedAt) }
        }
        try {
            while (true) {
                val before = lock.withLock { changes }
                val list = api.today()
                val current =
                    lock.withLock {
                        (changes == before).also { if (it) keep(list) }
                    }
                if (current) break
            }
            mutable.update { it.copy(failure = null) }
            // The band is an extra: the list stays usable when only this call fails.
            val pending =
                try {
                    api.reviewPending()
                } catch (_: TaskException) {
                    false
                }
            mutable.update { it.copy(reviewPending = pending) }
        } catch (e: TaskException) {
            // Without a server there is no list to show, not even an old one.
            mutable.update { if (e.failure == TaskFailure.NOT_CONFIGURED) TodayState(failure = e) else it.copy(failure = e) }
        } finally {
            mutable.update { it.copy(loading = false) }
        }
    }

    /** Adds a task to the top. Returns false when it was not added; the caller keeps the text. */
    suspend fun add(title: String): Boolean {
        val id = unsent?.takeIf { it.first == title }?.second ?: newId()
        unsent = title to id
        return change(id) {
            val task = api.add(id, title, memo = null)
            unsent = null
            ({ tasks -> tasks.with(task) })
        }
    }

    suspend fun complete(id: String): Boolean =
        change(id) {
            api.move(id, TaskStatus.DONE)
            ({ tasks -> tasks.filter { it.id != id } })
        }

    /** Puts a task back into 今やる: the undo of [complete], and the way back for a dormant one. */
    suspend fun restore(id: String): Boolean =
        change(id) {
            val task = api.move(id, TaskStatus.ACTIVE)
            ({ tasks -> tasks.with(task) })
        }

    suspend fun edit(
        id: String,
        edit: TaskEdit,
    ): Boolean =
        change(id) {
            val task = api.edit(id, edit)
            ({ tasks -> tasks.map { if (it.id == id) task else it } })
        }

    /** Turns a task back into a memo: the task is gone from the server and from the list. */
    suspend fun toMemo(id: String): TaskMemo? {
        var moved: TaskMemo? = null
        val worked =
            change(id) {
                moved = api.toMemo(id)
                ({ tasks -> tasks.filter { it.id != id } })
            }
        return moved.takeIf { worked }
    }

    /** In the server's order, newest first, so an undo puts the task back where it was. */
    private fun List<Task>.with(task: Task) =
        (filter { it.id != task.id } + task).sortedWith(compareByDescending<Task> { it.createdAt }.thenByDescending { it.id })

    fun dismissFailure() = mutable.update { it.copy(failure = null) }

    /** Drops what belongs to a server the app no longer talks to. */
    suspend fun forget() {
        cache.clear()
        lock.withLock { changes++ }
        mutable.value = TodayState()
    }

    /** Makes one call for the user, then applies its result to the list that is on the screen by then. */
    private suspend fun change(
        id: String,
        call: suspend () -> (List<Task>) -> List<Task>,
    ): Boolean {
        mutable.update { it.copy(busy = it.busy + id) }
        return try {
            val apply = call()
            lock.withLock {
                changes++
                state.value.tasks?.let { keep(TaskList(apply(it), state.value.dormantCount)) }
            }
            mutable.update { it.copy(failure = null) }
            true
        } catch (e: TaskException) {
            mutable.update { it.copy(failure = e) }
            false
        } finally {
            mutable.update { it.copy(busy = it.busy - id) }
        }
    }

    private suspend fun keep(list: TaskList) {
        val now = clock.nowMillis()
        show(list, now)
        cache.save(SavedToday(list, now))
    }

    private fun show(
        list: TaskList,
        readAt: Long,
    ) = mutable.update { it.copy(tasks = list.tasks, dormantCount = list.dormantCount, readAt = readAt) }
}
