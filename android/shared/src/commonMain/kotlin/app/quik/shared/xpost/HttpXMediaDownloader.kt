package app.quik.shared.xpost

import io.ktor.client.HttpClient
import io.ktor.client.call.body
import io.ktor.client.request.prepareGet
import io.ktor.http.URLProtocol
import io.ktor.http.Url
import io.ktor.http.contentLength
import kotlinx.coroutines.CancellationException

/**
 * Fetches a post's image or video from X's media hosts. Only https URLs under twimg.com are requested, whatever the
 * API answered, and no token is sent with them (x-post-media spec).
 */
class HttpXMediaDownloader(
    private val client: HttpClient,
    private val maxBytes: Long = XImport.MAX_MEDIA_BYTES,
) : XMediaDownloader {
    private sealed interface One {
        class Got(
            val bytes: ByteArray,
        ) : One

        data object TooLarge : One

        data object Gone : One

        class Temporary(
            val message: String,
        ) : One
    }

    override suspend fun download(media: XMedia): XDownload {
        var tooLarge = false
        for (url in media.urls) {
            val parsed = allowed(url) ?: continue
            when (val one = fetch(parsed)) {
                is One.Got -> return XDownload.Got(one.bytes, fileName(parsed), mimeType(media, parsed))
                One.TooLarge -> tooLarge = true
                One.Gone -> Unit
                is One.Temporary -> return XDownload.Temporary(one.message)
            }
        }
        return if (tooLarge) XDownload.TooLarge else XDownload.Skipped
    }

    private fun allowed(url: String): Url? {
        val parsed = runCatching { Url(url) }.getOrNull() ?: return null
        val host = parsed.host.lowercase()
        val trusted = host == MEDIA_HOST || host.endsWith(".$MEDIA_HOST")
        return parsed.takeIf { url.startsWith("https://") && it.protocol == URLProtocol.HTTPS && trusted }
    }

    private suspend fun fetch(url: Url): One =
        try {
            client.prepareGet(url).execute { response ->
                val code = response.status.value
                val declared = response.contentLength()
                when {
                    code == 429 || code in 500..599 -> One.Temporary("HTTP $code")
                    code !in 200..299 -> One.Gone
                    // Checked before the body is read, so a file known to be too large is not downloaded.
                    declared != null && declared > maxBytes -> One.TooLarge
                    else -> response.body<ByteArray>().let { if (it.size > maxBytes) One.TooLarge else One.Got(it) }
                }
            }
        } catch (e: Exception) {
            if (e is CancellationException) throw e
            One.Temporary("通信に失敗: ${e.message ?: e::class.simpleName}")
        }

    private fun fileName(url: Url): String = url.encodedPath.substringAfterLast('/').ifBlank { "x-media" }

    private fun mimeType(
        media: XMedia,
        url: Url,
    ): String =
        if (media.video) {
            "video/mp4"
        } else {
            when (fileName(url).substringAfterLast('.', "").lowercase()) {
                "png" -> "image/png"
                "webp" -> "image/webp"
                "gif" -> "image/gif"
                else -> "image/jpeg"
            }
        }

    private companion object {
        const val MEDIA_HOST = "twimg.com"
    }
}
