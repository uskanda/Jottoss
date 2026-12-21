package app.quik.shared.xpost

import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.client.engine.mock.respondError
import io.ktor.client.request.HttpRequestData
import io.ktor.http.HttpStatusCode
import kotlinx.coroutines.test.runTest
import kotlinx.io.IOException
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue

class XMediaDownloaderTest {
    private val requests = mutableListOf<HttpRequestData>()
    private val sizes = mutableMapOf<String, Int>()
    private val errors = mutableMapOf<String, HttpStatusCode>()
    private var networkDown = false

    private val downloader =
        HttpXMediaDownloader(
            HttpClient(
                MockEngine { request ->
                    requests += request
                    if (networkDown) throw IOException("network down")
                    val url = request.url.toString()
                    errors[url]?.let { return@MockEngine respondError(it) }
                    respond(ByteArray(sizes[url] ?: 3) { 7 })
                },
            ),
            maxBytes = 10,
        )

    private fun photo(url: String) = XMedia("3_a", video = false, urls = listOf(url))

    private fun video(vararg urls: String) = XMedia("7_v", video = true, urls = urls.toList())

    @Test
    fun aPhotoIsFetchedWithItsNameAndTypeAndWithoutAnyToken() =
        runTest {
            val got = assertIs<XDownload.Got>(downloader.download(photo("https://pbs.twimg.com/media/AbC.png?name=small")))

            assertEquals("AbC.png", got.fileName)
            assertEquals("image/png", got.mimeType)
            assertContentEquals(ByteArray(3) { 7 }, got.bytes)
            assertNull(requests.single().headers["Authorization"])
        }

    @Test
    fun photoTypesFollowTheExtension() =
        runTest {
            mapOf(
                "a.jpg" to "image/jpeg",
                "a.jpeg" to "image/jpeg",
                "a.webp" to "image/webp",
                "a.gif" to "image/gif",
                "a" to "image/jpeg",
            ).forEach {
                val got = assertIs<XDownload.Got>(downloader.download(photo("https://pbs.twimg.com/media/${it.key}")))
                assertEquals(it.value, got.mimeType, it.key)
            }
        }

    @Test
    fun aVideoIsAnMp4() =
        runTest {
            val got = assertIs<XDownload.Got>(downloader.download(video("https://video.twimg.com/ext/vid/high.mp4?tag=12")))

            assertEquals("high.mp4", got.fileName)
            assertEquals("video/mp4", got.mimeType)
        }

    @Test
    fun aVideoOverTheLimitGivesWayToTheNextOne() =
        runTest {
            sizes["https://video.twimg.com/high.mp4"] = 11
            sizes["https://video.twimg.com/mid.mp4"] = 10

            val got =
                assertIs<XDownload.Got>(downloader.download(video("https://video.twimg.com/high.mp4", "https://video.twimg.com/mid.mp4")))

            assertEquals("mid.mp4", got.fileName)
            assertEquals(10, got.bytes.size)
        }

    @Test
    fun whenEveryVideoIsOverTheLimitNothingIsTaken() =
        runTest {
            sizes["https://video.twimg.com/high.mp4"] = 11
            sizes["https://video.twimg.com/mid.mp4"] = 12

            assertEquals(
                XDownload.TooLarge,
                downloader.download(video("https://video.twimg.com/high.mp4", "https://video.twimg.com/mid.mp4")),
            )
        }

    @Test
    fun urlsOutsideTwimgAreNeverRequested() =
        runTest {
            listOf(
                "https://example.com/a.jpg",
                "https://twimg.com.example.com/a.jpg",
                "https://eviltwimg.com/a.jpg",
                "http://pbs.twimg.com/a.jpg",
                "file:///etc/passwd",
                "not a url",
            ).forEach { assertEquals(XDownload.Skipped, downloader.download(photo(it)), it) }

            assertTrue(requests.isEmpty())
        }

    @Test
    fun aMissingFileIsSkippedAndATemporaryFailureIsReported() =
        runTest {
            errors["https://pbs.twimg.com/gone.jpg"] = HttpStatusCode.NotFound
            assertEquals(XDownload.Skipped, downloader.download(photo("https://pbs.twimg.com/gone.jpg")))

            errors["https://pbs.twimg.com/busy.jpg"] = HttpStatusCode.ServiceUnavailable
            assertIs<XDownload.Temporary>(downloader.download(photo("https://pbs.twimg.com/busy.jpg")))

            networkDown = true
            assertIs<XDownload.Temporary>(downloader.download(photo("https://pbs.twimg.com/a.jpg")))
        }
}
