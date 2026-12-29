package app.quik.shared.task

import app.quik.shared.data.FlushOutcome
import app.quik.shared.data.Replicator
import app.quik.shared.data.taskId
import app.quik.shared.data.toEntity
import app.quik.shared.data.toTask
import app.quik.shared.db.MetaKey
import app.quik.shared.db.OutboxKind
import app.quik.shared.db.QuikDatabase
import app.quik.shared.db.TaskEntity
import app.quik.shared.inbox.Clock
import app.quik.shared.sync.ApiException
import app.quik.shared.sync.ApiFailure
import app.quik.shared.sync.JottossApi
import app.quik.shared.sync.TaskMemo
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flow
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlin.time.Instant

data class TodayState(
    /** The active tasks to do now, the ones changed here included. */
    val tasks: List<Task> = emptyList(),
    /** Occurrences of repeating tasks whose day has not come, the nearest first. */
    val upcoming: List<Task> = emptyList(),
    val dormantCount: Int = 0,
    val reviewPending: Boolean = false,
    /** When the list last matched the server; null before it ever did. */
    val readAt: Long? = null,
    /** Tasks with changes the server has not taken yet. */
    val unsent: Set<String> = emptySet(),
    /** Tasks with a change the server refused; they are also in [unsent]. */
    val refusedTasks: Set<String> = emptySet(),
    /** Changes of any kind that wait to be sent. */
    val waiting: Int = 0,
    /** Changes of any kind that the server refused, for the user to settle in 送れなかった変更. */
    val refused: Int = 0,
    /** Why the last exchange with the server failed; null after one that worked. */
    val failure: String? = null,
    val offline: Boolean = false,
)

/**
 * The list of 今やる and what the user does to it (docs/android.md, "今やる"). Changes go to the copy on the device and
 * to the outbox together, and are sent at once; while the server cannot be reached they wait there.
 */
class TodayStore(
    private val db: QuikDatabase,
    private val replicator: Replicator,
    private val api: () -> JottossApi?,
    private val clock: Clock,
    private val newId: () -> String,
    /** Sends what waits in the outbox, without waiting for it. */
    private val send: () -> Unit,
    /** [send], then reads the list again. The server adds and removes occurrences of a repeating task by itself. */
    private val refreshLater: () -> Unit,
) {
    /** Today in Japan. An occurrence comes into the list on its day, also while the app stays open. */
    private val day: Flow<String> =
        flow {
            while (true) {
                emit(tokyoDate(clock.nowMillis()))
                delay(DAY_CHECK_MILLIS)
            }
        }.distinctUntilChanged()

    val state: Flow<TodayState> =
        combine(db.taskDao().observeActive(), db.metaDao().observeAll(), db.outboxDao().observeAll(), day) { tasks, meta, outbox, day ->
            val values = meta.associate { it.name to it.value }
            val (later, shown) = tasks.map { it.toTask() }.partition { it.showFrom != null && it.showFrom > day }
            TodayState(
                tasks = shown,
                upcoming = later.sortedWith(compareBy({ it.showFrom }, { it.id })),
                dormantCount = values[MetaKey.DORMANT_COUNT]?.toIntOrNull() ?: 0,
                reviewPending = values[MetaKey.REVIEW_PENDING] == "true",
                readAt = values[MetaKey.LAST_PULL]?.toLongOrNull(),
                unsent = outbox.map { it.taskId() }.toSet(),
                refusedTasks = outbox.filter { it.failed }.map { it.taskId() }.toSet(),
                waiting = outbox.count { !it.failed },
                refused = outbox.count { it.failed },
                failure = values[MetaKey.LAST_ERROR]?.ifEmpty { null },
                offline = values[MetaKey.OFFLINE] == "true",
            )
        }

    /** Adds a task to the top of the list and sends it. Returns its id. */
    suspend fun add(
        title: String,
        memo: String? = null,
    ): String {
        val id = newId()
        val payload =
            buildJsonObject {
                put("title", title)
                put("memo", memo)
            }.toString()
        replicator.enqueue(OutboxKind.CREATE_TASK, id, payload) {
            db.taskDao().upsert(
                TaskEntity(id, title, memo, ACTIVE, null, null, "", Instant.fromEpochMilliseconds(clock.nowMillis()).toString(), null),
            )
        }
        send()
        return id
    }

    suspend fun complete(id: String) = move(id, DONE)

    /** Puts a task back into 今やる: the undo of [complete]. */
    suspend fun restore(id: String) = move(id, ACTIVE)

    /**
     * Saves [edit], made on a screen that showed [task]. A date goes to the server only when the user chose it: the
     * server keeps a date it is sent, and otherwise picks the first day that fits the rule.
     */
    suspend fun edit(
        task: Task,
        edit: TaskEdit,
    ) {
        val before = task.repeatForm(tokyoDate(clock.nowMillis()))
        val rule = edit.recurrence
        // Changing which date the rule fills moves the date between the two fields. The server does that move.
        val swapped =
            rule != null && rule.dateField != before.field && edit.hardDue == task.softTarget && edit.softTarget == task.hardDue
        // Clearing both dates alone would end the repeat, so the rule goes along and the server fills in a date.
        val emptied = rule != null && edit.hardDue == null && edit.softTarget == null
        // An earlier change still waiting here may make the server fill in a date, so the end of a repeat says both dates.
        val ended = rule == null && task.recurrence != null
        // The day of an occurrence is the server's; only a task that does not repeat has one the owner chose.
        val shownBefore = task.showFrom.takeIf { task.recurrence == null }
        val shown = edit.showFrom?.takeIf { rule == null && (edit.hardDue == null || it <= edit.hardDue) }
        val fields =
            buildJsonObject {
                put("title", edit.title)
                put("memo", edit.memo)
                if (ended || (!swapped && edit.hardDue != task.hardDue)) put("hard_due", edit.hardDue)
                if (ended || (!swapped && edit.softTarget != task.softTarget)) put("soft_target", edit.softTarget)
                if (emptied || rule != before.rule()) {
                    put("recurrence", rule?.let { TaskJson.encodeToJsonElement(Recurrence.serializer(), it) } ?: JsonNull)
                }
                if (rule == null && shown != shownBefore) put("show_from", shown)
            }
        patch(task.id, fields) {
            it.copy(
                title = edit.title,
                memo = edit.memo,
                hardDue = edit.hardDue,
                softTarget = edit.softTarget,
                recurrence = rule?.let { r -> TaskJson.encodeToString(Recurrence.serializer(), r) },
                recurrenceLabel = rule?.label(),
                // A repeat keeps its day until the server says the next one; a repeat that ended shows right away.
                showFrom = if (rule != null) it.showFrom else shown,
            )
        }
    }

    private suspend fun move(
        id: String,
        status: String,
    ) = patch(id, buildJsonObject { put("status", status) }) { it.copy(status = status) }

    private suspend fun patch(
        id: String,
        fields: JsonObject,
        change: (TaskEntity) -> TaskEntity,
    ) {
        // A task that is not on the device, such as one just completed, may repeat too.
        var repeats = true
        replicator.enqueue(OutboxKind.PATCH_TASK, id, fields.toString()) {
            db.taskDao().get(id)?.let {
                repeats = it.recurrence != null
                db.taskDao().upsert(change(it))
            }
        }
        if (repeats) refreshLater() else send()
    }

    /**
     * Deletes the task and keeps its title as a memo, or goes back to the memo it was made from. It cannot be undone,
     * so it needs the server: the changes waiting go first. Every failure is an [ApiException].
     */
    suspend fun toMemo(id: String): TaskMemo {
        val server = api() ?: throw ApiException(ApiFailure.NOT_CONFIGURED, "サーバーを設定していません。")
        val flushed = replicator.flush()
        if (flushed is FlushOutcome.Stopped) throw flushed.cause
        if (db.outboxDao().countFor(id) > 0) {
            throw ApiException(ApiFailure.REFUSED, "このToDoには送れなかった変更があります。設定の「送れなかった変更」を先に片付けてください。")
        }
        val moved = server.taskToMemo(id)
        db.taskDao().delete(id)
        replicator.applyServerMemo(moved.memo)
        return moved
    }

    /**
     * Moves a repeating task to its next occurrence without completing it, or with [undo] takes that back. The server
     * works out the next day, so it needs the server: the changes waiting go first. Every failure is an [ApiException].
     */
    suspend fun skip(
        id: String,
        undo: Boolean = false,
    ): Task {
        val server = api() ?: throw ApiException(ApiFailure.NOT_CONFIGURED, "サーバーを設定していません。")
        val flushed = replicator.flush()
        if (flushed is FlushOutcome.Stopped) throw flushed.cause
        if (db.outboxDao().countFor(id) > 0) {
            throw ApiException(ApiFailure.REFUSED, "このToDoには送れなかった変更があります。設定の「送れなかった変更」を先に片付けてください。")
        }
        val moved = server.skipTask(id, undo)
        db.taskDao().upsert(moved.toEntity())
        // A list read before the skip may still be written over this copy, so the list is read once more.
        refreshLater()
        return moved
    }

    /** Sends what waits and reads the list again. */
    suspend fun refresh() = replicator.refresh()

    private companion object {
        const val ACTIVE = "active"
        const val DONE = "done"
        const val DAY_CHECK_MILLIS = 60_000L
    }
}
