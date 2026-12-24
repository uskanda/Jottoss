package app.quik.shared.task

import app.quik.shared.data.FlushOutcome
import app.quik.shared.data.Replicator
import app.quik.shared.data.toTask
import app.quik.shared.db.MetaKey
import app.quik.shared.db.OutboxEntity
import app.quik.shared.db.OutboxKind
import app.quik.shared.db.QuikDatabase
import app.quik.shared.db.TaskEntity
import app.quik.shared.inbox.Clock
import app.quik.shared.sync.ApiException
import app.quik.shared.sync.ApiFailure
import app.quik.shared.sync.JottossApi
import app.quik.shared.sync.SyncJson
import app.quik.shared.sync.TaskMemo
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlin.time.Instant

data class TodayState(
    /** The active tasks, the ones changed here included. */
    val tasks: List<Task> = emptyList(),
    val dormantCount: Int = 0,
    val reviewPending: Boolean = false,
    /** When the list last matched the server; null before it ever did. */
    val readAt: Long? = null,
    /** Tasks with changes the server has not taken yet. */
    val unsent: Set<String> = emptySet(),
    /** Changes of any kind that wait to be sent. */
    val waiting: Int = 0,
    /** Changes of any kind that the server refused, for the user to settle in 設定. */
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
) {
    val state: Flow<TodayState> =
        combine(db.taskDao().observeActive(), db.metaDao().observeAll(), db.outboxDao().observeAll()) { tasks, meta, outbox ->
            val values = meta.associate { it.name to it.value }
            TodayState(
                tasks = tasks.map { it.toTask() },
                dormantCount = values[MetaKey.DORMANT_COUNT]?.toIntOrNull() ?: 0,
                reviewPending = values[MetaKey.REVIEW_PENDING] == "true",
                readAt = values[MetaKey.LAST_PULL]?.toLongOrNull(),
                unsent = outbox.map { it.taskId() }.toSet(),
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

    suspend fun edit(
        id: String,
        edit: TaskEdit,
    ) {
        val fields =
            buildJsonObject {
                put("title", edit.title)
                put("memo", edit.memo)
                put("hard_due", edit.hardDue)
                put("soft_target", edit.softTarget)
            }
        patch(id, fields) { it.copy(title = edit.title, memo = edit.memo, hardDue = edit.hardDue, softTarget = edit.softTarget) }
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
        replicator.enqueue(OutboxKind.PATCH_TASK, id, fields.toString()) {
            db.taskDao().get(id)?.let { db.taskDao().upsert(change(it)) }
        }
        send()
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

    /** Sends what waits and reads the list again. */
    suspend fun refresh() = replicator.refresh()

    private companion object {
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

        const val ACTIVE = "active"
        const val DONE = "done"
    }
}
