package app.quik.shared.xpost

import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.client.request.HttpRequestData
import io.ktor.http.HttpMethod
import io.ktor.http.HttpStatusCode
import kotlinx.coroutines.test.runTest
import kotlinx.io.IOException
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertTrue

class XApiPostReaderTest {
    private val requests = mutableListOf<HttpRequestData>()
    private var status = HttpStatusCode.OK
    private var response = """{"data":{"id":"123","text":"hello"}}"""
    private var networkDown = false
    private var settings = XSettings(enabled = true, bearerToken = "token-1", source = XSource.X_API)

    private val reader =
        XApiPostReader(
            HttpClient(
                MockEngine { request ->
                    requests += request
                    if (networkDown) throw IOException("network down")
                    respond(response, status)
                },
            ),
        ) { settings }

    private suspend fun post(): XPost = assertIs<XReadResult.Read>(reader.read("123")).post

    private suspend fun failure(): XReadResult.Unavailable = assertIs<XReadResult.Unavailable>(reader.read("123"))

    @Test
    fun theRequestAsksTheOfficialEndpointForMediaAndLinks() =
        runTest {
            post()

            val request = requests.single()
            assertEquals(HttpMethod.Get, request.method)
            assertEquals("https://api.x.com/2/tweets/123", request.url.toString().substringBefore('?'))
            assertEquals("Bearer token-1", request.headers["Authorization"])
            assertEquals("attachments.media_keys", request.url.parameters["expansions"])
            assertEquals("attachments,entities,note_tweet", request.url.parameters["tweet.fields"])
            assertEquals("type,url,variants,preview_image_url", request.url.parameters["media.fields"])
        }

    @Test
    fun photosComeInThePostsOrderWithTheirUrls() =
        runTest {
            response =
                """
                {"data":{"id":"123","attachments":{"media_keys":["3_b","3_a"]}},
                 "includes":{"media":[
                   {"media_key":"3_a","type":"photo","url":"https://pbs.twimg.com/media/A.jpg"},
                   {"media_key":"3_b","type":"photo","url":"https://pbs.twimg.com/media/B.png"}]}}
                """.trimIndent()

            assertEquals(
                listOf(
                    XMedia("3_b", video = false, urls = listOf("https://pbs.twimg.com/media/B.png")),
                    XMedia("3_a", video = false, urls = listOf("https://pbs.twimg.com/media/A.jpg")),
                ),
                post().media,
            )
        }

    @Test
    fun aVideoOffersItsMp4sFromTheHighestBitRateDown() =
        runTest {
            response =
                """
                {"data":{"id":"123","attachments":{"media_keys":["7_v","16_g"]}},
                 "includes":{"media":[
                   {"media_key":"7_v","type":"video","preview_image_url":"https://pbs.twimg.com/p.jpg","variants":[
                     {"bit_rate":632000,"content_type":"video/mp4","url":"https://video.twimg.com/low.mp4"},
                     {"content_type":"application/x-mpegURL","url":"https://video.twimg.com/pl.m3u8"},
                     {"bit_rate":2176000,"content_type":"video/mp4","url":"https://video.twimg.com/high.mp4"},
                     {"bit_rate":950000,"content_type":"video/mp4","url":"https://video.twimg.com/mid.mp4"}]},
                   {"media_key":"16_g","type":"animated_gif","variants":[
                     {"bit_rate":0,"content_type":"video/mp4","url":"https://video.twimg.com/gif.mp4"}]}]}}
                """.trimIndent()

            assertEquals(
                listOf(
                    XMedia(
                        "7_v",
                        video = true,
                        urls =
                            listOf(
                                "https://video.twimg.com/high.mp4",
                                "https://video.twimg.com/mid.mp4",
                                "https://video.twimg.com/low.mp4",
                            ),
                    ),
                    XMedia("16_g", video = true, urls = listOf("https://video.twimg.com/gif.mp4")),
                ),
                post().media,
            )
        }

    @Test
    fun linksAreUnshortenedAndThePostsOwnMediaLinksAreLeftOut() =
        runTest {
            response =
                """
                {"data":{"id":"123","entities":{"urls":[
                   {"url":"https://t.co/a","expanded_url":"https://example.com/short","unwound_url":"https://example.com/article"},
                   {"url":"https://t.co/b","expanded_url":"https://example.org/page"},
                   {"url":"https://t.co/c","expanded_url":"https://x.com/someone/status/123/photo/1","media_key":"3_a"},
                   {"url":"https://t.co/d","expanded_url":"https://x.com/someone/status/123/video/1"},
                   {"url":"https://t.co/e","expanded_url":"https://x.com/other/status/999"},
                   {"url":"https://t.co/f","expanded_url":"javascript:alert(1)"},
                   {"url":"https://t.co/g","expanded_url":"https://example.org/page"}]},
                 "note_tweet":{"text":"long","entities":{"urls":[
                   {"url":"https://t.co/h","expanded_url":"https://example.net/long"}]}}}}
                """.trimIndent()

            assertEquals(
                listOf(
                    "https://example.com/article",
                    "https://example.org/page",
                    "https://x.com/other/status/999",
                    "https://example.net/long",
                ),
                post().links,
            )
        }

    @Test
    fun aPostWithoutMediaOrLinksIsReadAsEmpty() =
        runTest {
            assertEquals(XPost("123", emptyList(), emptyList()), post())
        }

    @Test
    fun withoutUsableSettingsNothingIsSent() =
        runTest {
            settings = XSettings(enabled = false, bearerToken = "token-1", source = XSource.X_API)
            assertEquals(XFailure.NOT_CONFIGURED, failure().reason)
            settings = XSettings(enabled = true, bearerToken = "", source = XSource.X_API)
            assertEquals(XFailure.NOT_CONFIGURED, failure().reason)
            // The token stays on the device when the server is the chosen source.
            settings = XSettings(enabled = true, bearerToken = "token-1", source = XSource.SERVER)
            assertEquals(XFailure.NOT_CONFIGURED, failure().reason)

            assertTrue(requests.isEmpty())
        }

    @Test
    fun aPostThatCannotBeReadIsAPermanentFailure() =
        runTest {
            response =
                """{"errors":[{"title":"Not Found Error","detail":"Could not find tweet","type":"https://api.x.com/2/problems/resource-not-found"}]}"""

            val failure = failure()

            assertEquals(XFailure.PERMANENT, failure.reason)
            assertTrue("読めない" in failure.message, failure.message)
        }

    @Test
    fun rejectedTokensAndMissingCreditsArePermanent() =
        runTest {
            status = HttpStatusCode.Unauthorized
            assertEquals(XFailure.PERMANENT, failure().reason)
            assertTrue("Bearer Token" in failure().message)
            listOf(HttpStatusCode.PaymentRequired, HttpStatusCode.Forbidden, HttpStatusCode.NotFound, HttpStatusCode.BadRequest).forEach {
                status = it
                assertEquals(XFailure.PERMANENT, failure().reason, it.toString())
            }
        }

    @Test
    fun rateLimitsServerErrorsAndNetworkFailuresAreTemporary() =
        runTest {
            listOf(HttpStatusCode.TooManyRequests, HttpStatusCode.InternalServerError, HttpStatusCode.ServiceUnavailable).forEach {
                status = it
                assertEquals(XFailure.TEMPORARY, failure().reason, it.toString())
            }
            status = HttpStatusCode.OK
            networkDown = true
            assertEquals(XFailure.TEMPORARY, failure().reason)
        }

    @Test
    fun anAnswerThatIsNotJsonIsPermanent() =
        runTest {
            response = "<html>"

            assertEquals(XFailure.PERMANENT, failure().reason)
        }

    @Test
    fun anIdThatIsNotANumberIsNeverSent() =
        runTest {
            assertIs<XReadResult.Unavailable>(reader.read("12/../x"))

            assertTrue(requests.isEmpty())
        }
}
