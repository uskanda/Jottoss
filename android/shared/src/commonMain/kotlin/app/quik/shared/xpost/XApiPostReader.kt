package app.quik.shared.xpost

import io.ktor.client.HttpClient
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.request.parameter
import io.ktor.client.statement.bodyAsText
import io.ktor.http.HttpHeaders
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * Reads a post with the official X API v2 (add-x-post-media design.md, decision 1, lists the sources). The Bearer
 * Token goes to api.x.com only. No unofficial endpoint and no web page is read.
 */
class XApiPostReader(
    private val client: HttpClient,
    private val settings: () -> XSettings,
) : XPostReader {
    override suspend fun read(id: String): XReadResult {
        val current = settings()
        // The token goes to api.x.com only while the X API is the chosen source.
        if (!current.usable || current.source != XSource.X_API) return XReadResult.Unavailable(XFailure.NOT_CONFIGURED, "Xの設定がない")
        if (!ID.matches(id)) return XReadResult.Unavailable(XFailure.PERMANENT, "ポストのidが正しくない")
        val response =
            try {
                client.get("$ENDPOINT/$id") {
                    header(HttpHeaders.Authorization, "Bearer ${current.bearerToken.trim()}")
                    parameter("tweet.fields", "attachments,entities,note_tweet")
                    parameter("expansions", "attachments.media_keys")
                    parameter("media.fields", "type,url,variants,preview_image_url")
                }
            } catch (e: Exception) {
                if (e is CancellationException) throw e
                return XReadResult.Unavailable(XFailure.TEMPORARY, "通信に失敗: ${e.message ?: e::class.simpleName}")
            }
        val code = response.status.value
        if (code !in 200..299) return failure(code)
        val root =
            runCatching { Json.parseToJsonElement(response.bodyAsText()) as? JsonObject }.getOrNull()
                ?: return XReadResult.Unavailable(XFailure.PERMANENT, "X APIの応答を読めない")
        // A deleted or protected post comes back without "data", whatever the status.
        val data = root.obj("data") ?: return XReadResult.Unavailable(XFailure.PERMANENT, "ポストを読めない（削除されたか、非公開）")
        return XReadResult.Read(XPost(id, media(data, root), links(data, id)))
    }

    private fun failure(code: Int): XReadResult.Unavailable =
        when (code) {
            401 -> XReadResult.Unavailable(XFailure.PERMANENT, "Bearer Tokenが拒否された（HTTP 401）")
            402 -> XReadResult.Unavailable(XFailure.PERMANENT, "X APIのクレジットが足りない（HTTP 402）")
            403 -> XReadResult.Unavailable(XFailure.PERMANENT, "X APIに拒否された。クレジットとアプリの登録を確かめる（HTTP 403）")
            404 -> XReadResult.Unavailable(XFailure.PERMANENT, "ポストを読めない（HTTP 404）")
            429 -> XReadResult.Unavailable(XFailure.TEMPORARY, "X APIの回数の上限に達した（HTTP 429）")
            in 500..599 -> XReadResult.Unavailable(XFailure.TEMPORARY, "X APIの側の障害（HTTP $code）")
            else -> XReadResult.Unavailable(XFailure.PERMANENT, "X APIが失敗を返した（HTTP $code）")
        }

    /** The post's media in the order the post shows them; "includes" holds the details by key. */
    private fun media(
        data: JsonObject,
        root: JsonObject,
    ): List<XMedia> {
        val byKey =
            root
                .obj("includes")
                ?.array("media")
                .orEmpty()
                .mapNotNull { it as? JsonObject }
                .associateBy { it.string("media_key") }
        return data
            .obj("attachments")
            ?.array("media_keys")
            .orEmpty()
            .mapNotNull { (it as? JsonPrimitive)?.content }
            .mapNotNull { key ->
                val item = byKey[key] ?: return@mapNotNull null
                when (item.string("type")) {
                    "photo" -> item.string("url")?.let { XMedia(key, video = false, urls = listOf(it)) }
                    "video", "animated_gif" -> XMedia(key, video = true, urls = mp4s(item)).takeIf { it.urls.isNotEmpty() }
                    else -> null
                }
            }
    }

    /** The MP4 files of a video, highest bit rate first. Streaming playlists are left out. */
    private fun mp4s(item: JsonObject): List<String> =
        item
            .array("variants")
            .orEmpty()
            .mapNotNull { it as? JsonObject }
            .filter { it.string("content_type") == "video/mp4" }
            .sortedByDescending { (it["bit_rate"] as? JsonPrimitive)?.content?.toLongOrNull() ?: 0L }
            .mapNotNull { it.string("url") }

    /** The pages the post links to. Links to the post's own photos and videos are not links to keep. */
    private fun links(
        data: JsonObject,
        id: String,
    ): List<String> {
        val entries =
            data.obj("entities")?.array("urls").orEmpty() +
                data
                    .obj("note_tweet")
                    ?.obj("entities")
                    ?.array("urls")
                    .orEmpty()
        return entries
            .mapNotNull { it as? JsonObject }
            .filter { it["media_key"] == null }
            .mapNotNull { it.string("unwound_url") ?: it.string("expanded_url") }
            .filter { it.startsWith("https://") || it.startsWith("http://") }
            .filterNot { OWN_MEDIA.containsMatchIn(it) || xPostIds(it) == listOf(id) }
            .distinct()
    }

    private fun JsonObject.obj(name: String): JsonObject? = this[name] as? JsonObject

    private fun JsonObject.array(name: String): List<JsonElement>? = this[name] as? JsonArray

    private fun JsonObject.string(name: String): String? = (this[name] as? JsonPrimitive)?.takeIf { it.isString }?.content

    private companion object {
        const val ENDPOINT = "https://api.x.com/2/tweets"
        val ID = Regex("""\d{1,19}""")
        val OWN_MEDIA = Regex("""/status/\d+/(?:photo|video)/\d+$""")
    }
}
