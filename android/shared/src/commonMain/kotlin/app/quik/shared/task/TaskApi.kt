package app.quik.shared.task

import app.quik.shared.sync.HttpSyncApi
import app.quik.shared.sync.SyncSettings
import io.ktor.client.HttpClient
import io.ktor.client.plugins.timeout
import io.ktor.client.request.header
import io.ktor.client.request.parameter
import io.ktor.client.request.request
import io.ktor.client.request.setBody
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentType
import io.ktor.http.HttpMethod
import io.ktor.http.content.ByteArrayContent
import io.ktor.http.encodeURLPathPart
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.DeserializationStrategy
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

enum class TaskFailure {
    /** Sync is not set up, so there is no server to ask. */
    NOT_CONFIGURED,

    /** The server could not be reached. */
    OFFLINE,

    /** Cloudflare Access refused the service token. */
    AUTH,

    /** The server answered with a failure, or with something unreadable. */
    SERVER,
}

/** A call failed; [message] is shown to the user. */
class TaskException(
    val failure: TaskFailure,
    message: String,
) : Exception(message)

/** The Jottoss server's task calls. Every failure is a [TaskException]. */
interface TaskApi {
    suspend fun today(): TaskList

    suspend fun add(
        id: String,
        title: String,
        memo: String?,
    ): Task

    suspend fun move(
        id: String,
        status: TaskStatus,
    ): Task

    suspend fun edit(
        id: String,
        edit: TaskEdit,
    ): Task

    /** Whether this week's review has something to look at. Asking does not start the review. */
    suspend fun reviewPending(): Boolean

    /** Turns a memo the server knows into a task. A memo without text needs a [title]. */
    suspend fun fromMemo(
        memoId: String,
        title: String?,
    ): MemoTask

    /** Deletes a task and keeps only its title as a memo, or goes back to the memo it was made from. It cannot be undone. */
    suspend fun toMemo(id: String): TaskMemo

    suspend fun search(query: String): SearchAnswer
}

/**
 * Talks to the Worker in `src/` with the sync settings' server and service token (docs/android.md, "タスク").
 * [client] must not follow redirects, for the reason [HttpSyncApi] gives, and must have HttpTimeout installed.
 */
class HttpTaskApi(
    private val client: HttpClient,
    private val settings: () -> SyncSettings?,
) : TaskApi {
    override suspend fun today(): TaskList = call(TaskList.serializer(), HttpMethod.Get, "/api/tasks")

    override suspend fun add(
        id: String,
        title: String,
        memo: String?,
    ): Task =
        call(
            TaskAnswer.serializer(),
            HttpMethod.Post,
            "/api/tasks",
            buildJsonObject {
                put("id", id)
                put("title", title)
                put("memo", memo)
            },
        ).task

    override suspend fun move(
        id: String,
        status: TaskStatus,
    ): Task = patch(id, buildJsonObject { put("status", TaskJson.encodeToJsonElement(TaskStatus.serializer(), status)) })

    override suspend fun edit(
        id: String,
        edit: TaskEdit,
    ): Task =
        patch(
            id,
            buildJsonObject {
                put("title", edit.title)
                put("memo", edit.memo)
                put("hard_due", edit.hardDue)
                put("soft_target", edit.softTarget)
            },
        )

    private suspend fun patch(
        id: String,
        body: JsonObject,
    ): Task = call(TaskAnswer.serializer(), HttpMethod.Patch, "/api/tasks/${id.encodeURLPathPart()}", body).task

    override suspend fun reviewPending(): Boolean = call(ReviewAnswer.serializer(), HttpMethod.Get, "/api/review/pending").pending

    override suspend fun fromMemo(
        memoId: String,
        title: String?,
    ): MemoTask {
        // The server refuses a null title, so the field is left out.
        val body = buildJsonObject { if (title != null) put("title", title) }
        val answer = call(MemoTaskAnswer.serializer(), HttpMethod.Post, "/api/memos/${memoId.encodeURLPathPart()}/task", body)
        return MemoTask(answer.task, answer.created)
    }

    override suspend fun toMemo(id: String): TaskMemo {
        val answer = call(TaskMemoAnswer.serializer(), HttpMethod.Post, "/api/tasks/${id.encodeURLPathPart()}/memo", buildJsonObject {})
        return TaskMemo(answer.memo.id, answer.created)
    }

    override suspend fun search(query: String): SearchAnswer =
        call(SearchAnswer.serializer(), HttpMethod.Get, "/api/search", query = mapOf("q" to query))

    private suspend fun <T> call(
        answer: DeserializationStrategy<T>,
        method: HttpMethod,
        path: String,
        body: JsonObject? = null,
        query: Map<String, String> = emptyMap(),
    ): T {
        val server = settings() ?: throw TaskException(TaskFailure.NOT_CONFIGURED, "サーバーを設定していません。メニューの「同期」で設定してください。")
        val (code, text) =
            try {
                val response =
                    client.request(server.serverUrl + path) {
                        this.method = method
                        query.forEach { (name, value) -> parameter(name, value) }
                        header(HttpSyncApi.CLIENT_ID, server.clientId)
                        header(HttpSyncApi.CLIENT_SECRET, server.clientSecret)
                        timeout { requestTimeoutMillis = TIMEOUT_MILLIS }
                        if (body != null) setBody(ByteArrayContent(body.toString().encodeToByteArray(), ContentType.Application.Json))
                    }
                response.status.value to response.bodyAsText()
            } catch (e: Exception) {
                if (e is CancellationException) throw e
                throw TaskException(TaskFailure.OFFLINE, "サーバーと通信できませんでした。")
            }
        if (code !in 200..299) throw refusal(code, text)
        return try {
            TaskJson.decodeFromString(answer, text)
        } catch (e: IllegalArgumentException) {
            throw TaskException(TaskFailure.SERVER, "サーバーの応答を読めませんでした。サーバーのURLを確かめてください。")
        }
    }

    private fun refusal(
        code: Int,
        text: String,
    ): TaskException {
        if (code in 300..399 || code == 401 || code == 403) {
            return TaskException(TaskFailure.AUTH, "認証で拒否されました（HTTP $code）。メニューの「同期」でClient IDとClient Secretを確かめてください。")
        }
        val reason =
            runCatching { (TaskJson.parseToJsonElement(text) as? JsonObject)?.get("error") as? JsonPrimitive }
                .getOrNull()
                ?.takeIf { it.isString }
                ?.content
        return TaskException(TaskFailure.SERVER, "サーバーが受け付けませんでした（${reason ?: "HTTP $code"}）。")
    }

    @Serializable
    private data class TaskAnswer(
        val task: Task,
    )

    @Serializable
    private data class MemoTaskAnswer(
        val task: Task,
        val created: Boolean,
    )

    @Serializable
    private data class TaskMemoAnswer(
        val memo: MemoId,
        val created: Boolean,
    )

    @Serializable
    private data class MemoId(
        val id: String,
    )

    @Serializable
    private data class ReviewAnswer(
        val pending: Boolean,
    )

    companion object {
        /** The user waits for these calls, so they give up well before the sync does. */
        const val TIMEOUT_MILLIS = 15_000L
    }
}
