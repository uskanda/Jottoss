package app.quik.shared.sync

import io.ktor.client.HttpClient
import io.ktor.client.request.HttpRequestBuilder
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.request.parameter
import io.ktor.client.request.post
import io.ktor.client.request.put
import io.ktor.client.request.setBody
import io.ktor.client.statement.HttpResponse
import io.ktor.client.statement.bodyAsText
import io.ktor.client.statement.readRawBytes
import io.ktor.http.ContentType
import io.ktor.http.content.ByteArrayContent
import kotlinx.coroutines.CancellationException

/** A sync attempt failed; [message] is shown to the user on the settings screen. */
class SyncException(
    message: String,
    /** The server could not be reached; trying again later may work. */
    val offline: Boolean = false,
) : Exception(message)

/** The calls the device makes to the sync server. Every failure is a [SyncException]. */
interface SyncApi {
    suspend fun sync(request: SyncRequest): SyncResponse

    /** Stores an attachment file. Returns false when the server refuses it because the memo was deleted there. */
    suspend fun upload(
        attachmentId: String,
        memoId: String,
        fileName: String,
        mimeType: String,
        data: ByteArray,
    ): Boolean

    suspend fun download(attachmentId: String): ByteArray
}

/**
 * Talks to the Worker in `server/`. [client] must not follow redirects: Cloudflare Access answers a wrong service
 * token with a redirect to its sign-in page, which would otherwise look like a successful response.
 */
class HttpSyncApi(
    private val client: HttpClient,
    private val settings: SyncSettings,
) : SyncApi {
    override suspend fun sync(request: SyncRequest): SyncResponse {
        val response =
            call {
                client.post("${settings.serverUrl}/api/sync") {
                    authorize()
                    setBody(
                        ByteArrayContent(
                            SyncJson.encodeToString(SyncRequest.serializer(), request).encodeToByteArray(),
                            ContentType.Application.Json,
                        ),
                    )
                }
            }
        ensureOk(response)
        return try {
            SyncJson.decodeFromString(SyncResponse.serializer(), response.bodyAsText())
        } catch (e: Exception) {
            if (e is CancellationException) throw e
            throw SyncException("サーバーの応答を読めませんでした。サーバーのURLを確かめてください。")
        }
    }

    override suspend fun upload(
        attachmentId: String,
        memoId: String,
        fileName: String,
        mimeType: String,
        data: ByteArray,
    ): Boolean {
        val response =
            call {
                client.put("${settings.serverUrl}/api/attachments/$attachmentId") {
                    authorize()
                    parameter("memoId", memoId)
                    parameter("fileName", fileName)
                    setBody(ByteArrayContent(data, ContentType.parse(mimeType)))
                }
            }
        if (response.status.value == HTTP_CONFLICT) return false
        ensureOk(response)
        return true
    }

    override suspend fun download(attachmentId: String): ByteArray {
        val response = call { client.get("${settings.serverUrl}/api/attachments/$attachmentId") { authorize() } }
        ensureOk(response)
        return response.readRawBytes()
    }

    private fun HttpRequestBuilder.authorize() {
        header(CLIENT_ID, settings.clientId)
        header(CLIENT_SECRET, settings.clientSecret)
    }

    private suspend fun call(block: suspend () -> HttpResponse): HttpResponse =
        try {
            block()
        } catch (e: Exception) {
            if (e is CancellationException) throw e
            throw SyncException("サーバーと通信できませんでした（${e.message ?: e::class.simpleName}）。", offline = true)
        }

    private fun ensureOk(response: HttpResponse) {
        val code = response.status.value
        when {
            code in 200..299 -> Unit
            code in 300..399 || code == 401 || code == 403 ->
                throw SyncException("認証で拒否されました（HTTP $code）。Client IDとClient Secretを確かめてください。")
            else -> throw SyncException("サーバーが失敗を返しました（HTTP $code）。")
        }
    }

    companion object {
        const val CLIENT_ID = "CF-Access-Client-Id"
        const val CLIENT_SECRET = "CF-Access-Client-Secret"
        private const val HTTP_CONFLICT = 409
    }
}
