package app.quik.shared.sync

import app.quik.shared.library.BookmarkPage
import app.quik.shared.library.LibraryApi
import app.quik.shared.library.LibraryKind
import app.quik.shared.library.LibrarySort
import app.quik.shared.library.MediaPage
import app.quik.shared.task.SearchAnswer
import app.quik.shared.task.Task
import app.quik.shared.task.TaskList
import io.ktor.client.HttpClient
import io.ktor.client.plugins.timeout
import io.ktor.client.request.header
import io.ktor.client.request.parameter
import io.ktor.client.request.request
import io.ktor.client.request.setBody
import io.ktor.client.statement.readRawBytes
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

enum class ApiFailure {
    /** No server is set up, so there is nothing to ask. */
    NOT_CONFIGURED,

    /** The server could not be reached, or did not answer in time. Sending again later may work. */
    OFFLINE,

    /** Cloudflare Access refused the service token. */
    AUTH,

    /** The server failed for now (5xx, 429). Sending again later may work. */
    SERVER,

    /** The server refused the request itself (4xx). Sending it again unchanged will not work. */
    REFUSED,

    /** The memo or task is not on the server (404). */
    GONE,

    /** The server answered with something unreadable. */
    UNREADABLE,
    ;

    /** Whether the same request may work later, so it is kept and sent again. */
    val transient: Boolean get() = this == OFFLINE || this == SERVER || this == AUTH || this == NOT_CONFIGURED
}

/** A call failed; [message] is shown to the user. */
class ApiException(
    val failure: ApiFailure,
    message: String,
    /** The HTTP status, when the server answered. */
    val status: Int? = null,
) : Exception(message)

/** A task made from a memo; [created] is false when the memo already had one. */
data class MemoTask(
    val task: Task,
    val created: Boolean,
)

/** The memo a task went back to. [created] is false when it went back to the memo it was made from. */
data class TaskMemo(
    val memo: MemoDto,
    val created: Boolean,
)

/**
 * The Jottoss server's API as the app uses it (`src/app.ts`, `src/memo-routes.ts`). Every failure is an
 * [ApiException]. The app writes memos and tasks with these calls and reads the server's changes with [pull].
 */
interface JottossApi {
    /** The memos changed after [cursor], deleted ones included. */
    suspend fun pull(cursor: Long): SyncResponse

    /** Sends memos of the version 2 app with the old sync, where the newer side wins. */
    suspend fun legacyPush(memos: List<MemoDto>)

    /** Stores an attachment file. False when the server refuses it because the memo was deleted there. */
    suspend fun upload(
        attachmentId: String,
        memoId: String,
        fileName: String,
        mimeType: String,
        data: ByteArray,
    ): Boolean

    suspend fun download(attachmentId: String): ByteArray

    suspend fun createMemo(
        id: String,
        body: String,
        entryPoint: String,
        sourceApp: String?,
        createdAt: Long,
    ): MemoDto

    suspend fun editMemo(
        id: String,
        body: String? = null,
        archived: Boolean? = null,
    ): MemoDto

    suspend fun deleteMemo(id: String)

    suspend fun removeAttachment(
        memoId: String,
        attachmentId: String,
    ): MemoDto

    /** Makes a task with [taskId] from a memo and archives the memo. A memo without text needs a [title]. */
    suspend fun memoToTask(
        memoId: String,
        taskId: String,
        title: String?,
    ): MemoTask

    suspend fun today(): TaskList

    suspend fun addTask(
        id: String,
        title: String,
        memo: String?,
    ): Task

    /** Changes the fields in [fields], with the server's names (`status`, `title`, `hard_due`…). */
    suspend fun patchTask(
        id: String,
        fields: JsonObject,
    ): Task

    /** Whether this week's review has something to look at. Asking does not start the review. */
    suspend fun reviewPending(): Boolean

    /** Deletes a task and keeps only its title as a memo, or goes back to the memo it was made from. */
    suspend fun taskToMemo(id: String): TaskMemo

    /** Moves a repeating task to its next occurrence without completing it; [undo] takes the last skip back. */
    suspend fun skipTask(
        id: String,
        undo: Boolean = false,
    ): Task

    suspend fun search(query: String): SearchAnswer
}

/**
 * Talks to the Worker in `src/` with the server settings' URL and service token. [client] must not follow redirects:
 * Cloudflare Access answers a wrong service token with a redirect to its sign-in page, which would otherwise look like
 * a successful response. [client] must have HttpTimeout installed.
 */
class HttpJottossApi(
    private val client: HttpClient,
    private val settings: () -> SyncSettings?,
) : JottossApi,
    LibraryApi {
    override suspend fun pull(cursor: Long): SyncResponse =
        call(SyncResponse.serializer(), HttpMethod.Post, "/api/sync", syncBody(SyncRequest(cursor, emptyList())), LONG_TIMEOUT_MILLIS)

    override suspend fun legacyPush(memos: List<MemoDto>) {
        // The answer lists the changes after the cursor: the largest one the server accepts asks for none.
        call(SyncResponse.serializer(), HttpMethod.Post, "/api/sync", syncBody(SyncRequest(MAX_CURSOR, memos)), LONG_TIMEOUT_MILLIS)
    }

    override suspend fun upload(
        attachmentId: String,
        memoId: String,
        fileName: String,
        mimeType: String,
        data: ByteArray,
    ): Boolean =
        try {
            send(
                HttpMethod.Put,
                "/api/attachments/${attachmentId.encodeURLPathPart()}",
                ByteArrayContent(data, ContentType.parse(mimeType)),
                LONG_TIMEOUT_MILLIS,
                mapOf("memoId" to memoId, "fileName" to fileName),
            )
            true
        } catch (e: ApiException) {
            if (e.status == HTTP_CONFLICT) false else throw e
        }

    override suspend fun download(attachmentId: String): ByteArray =
        send(HttpMethod.Get, "/api/attachments/${attachmentId.encodeURLPathPart()}", null, LONG_TIMEOUT_MILLIS).second

    override suspend fun createMemo(
        id: String,
        body: String,
        entryPoint: String,
        sourceApp: String?,
        createdAt: Long,
    ): MemoDto =
        call(
            MemoAnswer.serializer(),
            HttpMethod.Post,
            "/api/memos",
            buildJsonObject {
                put("id", id)
                put("body", body)
                put("entryPoint", entryPoint)
                if (sourceApp != null) put("sourceApp", sourceApp.take(SOURCE_APP_MAX))
                put("createdAt", createdAt)
            },
        ).memo

    override suspend fun editMemo(
        id: String,
        body: String?,
        archived: Boolean?,
    ): MemoDto =
        call(
            MemoAnswer.serializer(),
            HttpMethod.Patch,
            "/api/memos/${id.encodeURLPathPart()}",
            buildJsonObject {
                if (body != null) put("body", body)
                if (archived != null) put("archived", archived)
            },
        ).memo

    override suspend fun deleteMemo(id: String) {
        call(Deleted.serializer(), HttpMethod.Delete, "/api/memos/${id.encodeURLPathPart()}")
    }

    override suspend fun removeAttachment(
        memoId: String,
        attachmentId: String,
    ): MemoDto =
        call(
            MemoAnswer.serializer(),
            HttpMethod.Delete,
            "/api/memos/${memoId.encodeURLPathPart()}/attachments/${attachmentId.encodeURLPathPart()}",
        ).memo

    override suspend fun memoToTask(
        memoId: String,
        taskId: String,
        title: String?,
    ): MemoTask {
        val body =
            buildJsonObject {
                put("id", taskId)
                put("archive", true)
                // The server refuses a null title, so the field is left out.
                if (title != null) put("title", title)
            }
        val answer = call(MemoTaskAnswer.serializer(), HttpMethod.Post, "/api/memos/${memoId.encodeURLPathPart()}/task", body)
        return MemoTask(answer.task, answer.created)
    }

    override suspend fun today(): TaskList {
        val shown = call(TaskList.serializer(), HttpMethod.Get, "/api/tasks")
        val later = call(TaskList.serializer(), HttpMethod.Get, "/api/tasks", query = mapOf("upcoming" to "1"))
        return shown.copy(upcoming = later.tasks)
    }

    override suspend fun addTask(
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

    override suspend fun patchTask(
        id: String,
        fields: JsonObject,
    ): Task = call(TaskAnswer.serializer(), HttpMethod.Patch, "/api/tasks/${id.encodeURLPathPart()}", fields).task

    override suspend fun reviewPending(): Boolean = call(ReviewAnswer.serializer(), HttpMethod.Get, "/api/review/pending").pending

    override suspend fun taskToMemo(id: String): TaskMemo {
        val answer = call(TaskMemoAnswer.serializer(), HttpMethod.Post, "/api/tasks/${id.encodeURLPathPart()}/memo", buildJsonObject {})
        return TaskMemo(answer.memo, answer.created)
    }

    override suspend fun skipTask(
        id: String,
        undo: Boolean,
    ): Task =
        call(
            TaskAnswer.serializer(),
            HttpMethod.Post,
            "/api/tasks/${id.encodeURLPathPart()}/skip",
            buildJsonObject { put("undo", undo) },
        ).task

    override suspend fun search(query: String): SearchAnswer =
        call(SearchAnswer.serializer(), HttpMethod.Get, "/api/search", query = mapOf("q" to query))

    override suspend fun media(
        query: String?,
        cursor: String?,
    ): MediaPage = media(query, cursor, LibrarySort.NEWEST)

    override suspend fun bookmarks(
        query: String?,
        cursor: String?,
    ): BookmarkPage = bookmarks(query, cursor, LibrarySort.NEWEST)

    override suspend fun media(
        query: String?,
        cursor: String?,
        sort: LibrarySort,
    ): MediaPage = call(MediaPage.serializer(), HttpMethod.Get, "/api/media", query = listQuery(query, sort, cursor))

    override suspend fun bookmarks(
        query: String?,
        cursor: String?,
        sort: LibrarySort,
    ): BookmarkPage = call(BookmarkPage.serializer(), HttpMethod.Get, "/api/bookmarks", query = listQuery(query, sort, cursor))

    override suspend fun thumbnail(
        kind: LibraryKind,
        id: String,
    ): ByteArray = send(HttpMethod.Get, "/api${kind.path}/${id.encodeURLPathPart()}/thumbnail", null, TIMEOUT_MILLIS).second

    /** The cursor of a page belongs to its order, so the next page is asked for with the same [sort]. */
    private fun listQuery(
        query: String?,
        sort: LibrarySort,
        cursor: String?,
    ) = buildMap {
        if (query != null) put("q", query)
        if (sort.value != null) put("sort", sort.value)
        if (cursor != null) put("cursor", cursor)
    }

    private fun syncBody(request: SyncRequest) =
        ByteArrayContent(SyncJson.encodeToString(SyncRequest.serializer(), request).encodeToByteArray(), ContentType.Application.Json)

    private suspend fun <T> call(
        answer: DeserializationStrategy<T>,
        method: HttpMethod,
        path: String,
        body: Any? = null,
        timeoutMillis: Long = TIMEOUT_MILLIS,
        query: Map<String, String> = emptyMap(),
    ): T {
        val content =
            when (body) {
                null -> null
                is JsonObject -> ByteArrayContent(body.toString().encodeToByteArray(), ContentType.Application.Json)
                is ByteArrayContent -> body
                else -> error("unexpected body ${body::class}")
            }
        val (_, bytes) = send(method, path, content, timeoutMillis, query)
        return try {
            SyncJson.decodeFromString(answer, bytes.decodeToString())
        } catch (e: IllegalArgumentException) {
            throw ApiException(ApiFailure.UNREADABLE, "サーバーの応答を読めませんでした。サーバーのURLを確かめてください。")
        }
    }

    private suspend fun send(
        method: HttpMethod,
        path: String,
        content: ByteArrayContent?,
        timeoutMillis: Long,
        query: Map<String, String> = emptyMap(),
    ): Pair<Int, ByteArray> {
        val server = settings() ?: throw ApiException(ApiFailure.NOT_CONFIGURED, "サーバーを設定していません。右上の設定（歯車）で設定してください。")
        val (code, bytes) =
            try {
                val response =
                    client.request(server.serverUrl + path) {
                        this.method = method
                        query.forEach { (name, value) -> parameter(name, value) }
                        header(CLIENT_ID, server.clientId)
                        header(CLIENT_SECRET, server.clientSecret)
                        timeout { requestTimeoutMillis = timeoutMillis }
                        if (content != null) setBody(content)
                    }
                response.status.value to response.readRawBytes()
            } catch (e: Exception) {
                if (e is CancellationException) throw e
                throw ApiException(ApiFailure.OFFLINE, "サーバーと通信できませんでした。")
            }
        if (code !in 200..299) throw refusal(code, bytes.decodeToString())
        return code to bytes
    }

    private fun refusal(
        code: Int,
        text: String,
    ): ApiException {
        if (code in 300..399 || code == 401 || code == 403) {
            return ApiException(ApiFailure.AUTH, "認証で拒否されました（HTTP $code）。右上の設定（歯車）でClient IDとClient Secretを確かめてください。", code)
        }
        val reason =
            runCatching { (SyncJson.parseToJsonElement(text) as? JsonObject)?.get("error") as? JsonPrimitive }
                .getOrNull()
                ?.takeIf { it.isString }
                ?.content
        val detail = reason?.let { "$it、HTTP $code" } ?: "HTTP $code"
        return when {
            code == 404 -> ApiException(ApiFailure.GONE, "サーバーにありません（$detail）。", code)
            code == 429 || code >= 500 -> ApiException(ApiFailure.SERVER, "サーバーが一時的に失敗しました（$detail）。", code)
            else -> ApiException(ApiFailure.REFUSED, "サーバーが受け付けませんでした（$detail）。", code)
        }
    }

    @Serializable
    private data class MemoAnswer(
        val memo: MemoDto,
    )

    @Serializable
    private data class Deleted(
        val deleted: Boolean,
    )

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
        val memo: MemoDto,
        val created: Boolean,
    )

    @Serializable
    private data class ReviewAnswer(
        val pending: Boolean,
    )

    companion object {
        const val CLIENT_ID = "CF-Access-Client-Id"
        const val CLIENT_SECRET = "CF-Access-Client-Secret"

        /** The user may be waiting for these calls. */
        const val TIMEOUT_MILLIS = 15_000L

        /** Pulling every memo, sending files, and the one-time push after the update take longer. */
        const val LONG_TIMEOUT_MILLIS = 60_000L

        /** `Number.MAX_SAFE_INTEGER`, the largest cursor the server takes. */
        private const val MAX_CURSOR = 9_007_199_254_740_991L
        private const val SOURCE_APP_MAX = 100
        private const val HTTP_CONFLICT = 409
    }
}
