package app.quik.shared.xpost

import app.quik.shared.sync.HttpSyncApi
import app.quik.shared.sync.SyncSettings
import io.ktor.client.HttpClient
import io.ktor.client.plugins.timeout
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.statement.bodyAsText
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull

/**
 * Reads a post through the sync server's `GET /api/x/posts/:id` (read-x-posts-on-server design.md, decisions 1 and 2).
 * The server reads with FxTwitter and, for posts FxTwitter cannot return, the reader account. The request carries the
 * sync settings' Service Token and nothing else. [client] must not follow redirects and must have HttpTimeout
 * installed: Cloudflare Access answers a wrong Service Token with a redirect to its sign-in page.
 */
class ServerXPostReader(
    private val client: HttpClient,
    private val settings: () -> XSettings,
    private val sync: () -> SyncSettings?,
) : XPostReader {
    override suspend fun read(id: String): XReadResult {
        val current = settings()
        if (!current.enabled || current.source != XSource.SERVER) return XReadResult.Unavailable(XFailure.NOT_CONFIGURED, "Xの設定がない")
        val server = sync() ?: return XReadResult.Unavailable(XFailure.NOT_CONFIGURED, "同期の設定がない")
        if (!ID.matches(id)) return XReadResult.Unavailable(XFailure.PERMANENT, "ポストのidが正しくない")
        val response =
            try {
                client.get("${server.serverUrl}/api/x/posts/$id") {
                    header(HttpSyncApi.CLIENT_ID, server.clientId)
                    header(HttpSyncApi.CLIENT_SECRET, server.clientSecret)
                    timeout { requestTimeoutMillis = TIMEOUT_MILLIS }
                }
            } catch (e: Exception) {
                if (e is CancellationException) throw e
                return XReadResult.Unavailable(XFailure.TEMPORARY, "サーバーと通信できない: ${e.message ?: e::class.simpleName}")
            }
        val code = response.status.value
        if (code !in 200..299) return failure(code)
        val root =
            runCatching { Json.parseToJsonElement(response.bodyAsText()) as? JsonObject }.getOrNull()
                ?: return UNREADABLE
        root.obj("post")?.let { post -> return toPost(post, id)?.let { XReadResult.Read(it) } ?: UNREADABLE }
        val reason =
            when (root.string("failure")) {
                "TEMPORARY" -> XFailure.TEMPORARY
                "PERMANENT" -> XFailure.PERMANENT
                else -> return UNREADABLE
            }
        return XReadResult.Unavailable(reason, root.string("message") ?: "サーバーで読めない")
    }

    private fun failure(code: Int): XReadResult.Unavailable =
        when {
            code in 300..399 || code == 401 || code == 403 ->
                XReadResult.Unavailable(
                    XFailure.PERMANENT,
                    "サーバーの認証で拒否された（HTTP $code）。同期の設定のClient IDとClient Secretを確かめる",
                )
            code == 404 -> XReadResult.Unavailable(XFailure.PERMANENT, "サーバーがXのポストの読み取りに対応していない（HTTP 404）")
            code in 500..599 -> XReadResult.Unavailable(XFailure.TEMPORARY, "サーバーに届かないか、サーバーの側の障害（HTTP $code）")
            else -> XReadResult.Unavailable(XFailure.PERMANENT, "サーバーが失敗を返した（HTTP $code）")
        }

    /**
     * The post in the device's shape, or null when the answer lacks its lists. Media whose key could not name an
     * attachment (`<memo id>-x-<key>`, at most 64 characters) and links that are not web pages are left out.
     */
    private fun toPost(
        post: JsonObject,
        id: String,
    ): XPost? {
        val media = post.array("media") ?: return null
        val links = post.array("links") ?: return null
        return XPost(
            id,
            media.mapNotNull { (it as? JsonObject)?.let(::media) },
            links
                .mapNotNull { (it as? JsonPrimitive)?.takeIf { p -> p.isString }?.content }
                .filter { it.startsWith("https://") || it.startsWith("http://") }
                .distinct(),
        )
    }

    private fun media(item: JsonObject): XMedia? {
        val key = item.string("key")?.takeIf { KEY.matches(it) } ?: return null
        val video = (item["video"] as? JsonPrimitive)?.booleanOrNull ?: return null
        val urls = item.array("urls").orEmpty().mapNotNull { (it as? JsonPrimitive)?.takeIf { p -> p.isString }?.content }
        return XMedia(key, video, urls).takeIf { urls.isNotEmpty() }
    }

    private fun JsonObject.obj(name: String): JsonObject? = this[name] as? JsonObject

    private fun JsonObject.array(name: String): List<JsonElement>? = this[name] as? JsonArray

    private fun JsonObject.string(name: String): String? = (this[name] as? JsonPrimitive)?.takeIf { it.isString }?.content

    companion object {
        /** The server may wait on FxTwitter (10 s), its queue and twscrape (20 s) in turn (design.md, decision 5). */
        const val TIMEOUT_MILLIS = 90_000L

        private val ID = Regex("""\d{1,19}""")

        /** A memo id is a UUID (36 characters), and "-x-" takes 3 more of the 64 an attachment id may have. */
        private val KEY = Regex("""[A-Za-z0-9_]{1,25}""")

        private val UNREADABLE = XReadResult.Unavailable(XFailure.PERMANENT, "サーバーの応答を読めない")
    }
}

/** Reads with the source the X settings choose; the other source is never asked (x-post-media spec, "取得の手段"). */
class XSourcePostReader(
    private val settings: () -> XSettings,
    private val server: XPostReader,
    private val api: XPostReader,
) : XPostReader {
    override suspend fun read(id: String): XReadResult =
        when (settings().source) {
            XSource.SERVER -> server.read(id)
            XSource.X_API -> api.read(id)
        }
}
