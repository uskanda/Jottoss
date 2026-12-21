package app.quik.shared.xpost

import app.quik.shared.sync.HttpSyncApi
import app.quik.shared.sync.SyncSettings
import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.client.plugins.HttpTimeout
import io.ktor.client.plugins.HttpTimeoutCapability
import io.ktor.client.request.HttpRequestData
import io.ktor.http.HttpMethod
import io.ktor.http.HttpStatusCode
import io.ktor.http.headersOf
import kotlinx.coroutines.test.runTest
import kotlinx.io.IOException
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertTrue

class ServerXPostReaderTest {
    private val requests = mutableListOf<HttpRequestData>()
    private var status = HttpStatusCode.OK
    private var response = """{"post":{"id":"123","media":[],"links":[]},"source":"fxtwitter"}"""
    private var failWith: Throwable? = null
    private var settings = XSettings(enabled = true, source = XSource.SERVER)
    private var sync: SyncSettings? = SyncSettings("https://quik.example.com", "id.access", "secret-value")

    private val reader =
        ServerXPostReader(
            HttpClient(
                MockEngine { request ->
                    requests += request
                    failWith?.let { throw it }
                    respond(response, status, headersOf("Content-Type", "application/json"))
                },
            ) {
                followRedirects = false
                install(HttpTimeout)
            },
            settings = { settings },
            sync = { sync },
        )

    private suspend fun post(): XPost = assertIs<XReadResult.Read>(reader.read("123")).post

    private suspend fun failure(): XReadResult.Unavailable = assertIs<XReadResult.Unavailable>(reader.read("123"))

    @Test
    fun theRequestGoesToTheSyncServerWithTheServiceToken() =
        runTest {
            post()

            val request = requests.single()
            assertEquals(HttpMethod.Get, request.method)
            assertEquals("https://quik.example.com/api/x/posts/123", request.url.toString())
            assertEquals("id.access", request.headers[HttpSyncApi.CLIENT_ID])
            assertEquals("secret-value", request.headers[HttpSyncApi.CLIENT_SECRET])
            assertEquals(null, request.headers["Authorization"])
        }

    @Test
    fun theServerIsGivenNinetySecondsToAnswer() =
        runTest {
            post()

            assertEquals(90_000L, requests.single().getCapabilityOrNull(HttpTimeoutCapability)?.requestTimeoutMillis)
        }

    @Test
    fun aReadPostKeepsTheServersMediaAndLinks() =
        runTest {
            response =
                """
                {"post":{"id":"123","media":[
                   {"key":"3_456","video":false,"urls":["https://pbs.twimg.com/media/a.jpg?name=orig"]},
                   {"key":"7_789","video":true,"urls":["https://video.twimg.com/high.mp4","https://video.twimg.com/low.mp4"]}],
                 "links":["https://example.com/article"]},
                 "source":"twscrape"}
                """.trimIndent()

            assertEquals(
                XPost(
                    "123",
                    listOf(
                        XMedia("3_456", video = false, urls = listOf("https://pbs.twimg.com/media/a.jpg?name=orig")),
                        XMedia("7_789", video = true, urls = listOf("https://video.twimg.com/high.mp4", "https://video.twimg.com/low.mp4")),
                    ),
                    listOf("https://example.com/article"),
                ),
                post(),
            )
        }

    @Test
    fun mediaWhoseKeyCannotNameAnAttachmentIsLeftOut() =
        runTest {
            response =
                """
                {"post":{"id":"123","media":[
                   {"key":"../x","video":false,"urls":["https://pbs.twimg.com/media/a.jpg"]},
                   {"key":"3_${"1".repeat(40)}","video":false,"urls":["https://pbs.twimg.com/media/b.jpg"]},
                   {"key":"3_ok","video":false,"urls":[]},
                   {"key":"3_good","video":false,"urls":["https://pbs.twimg.com/media/c.jpg"]}],
                 "links":["javascript:alert(1)","https://example.com/"]},
                 "source":"fxtwitter"}
                """.trimIndent()

            val post = post()

            assertEquals(listOf("3_good"), post.media.map { it.key })
            assertEquals(listOf("https://example.com/"), post.links)
        }

    @Test
    fun theServersFailuresKeepTheirKindAndMessage() =
        runTest {
            response = """{"failure":"TEMPORARY","message":"twscrapeの1日の上限（30件）に達した"}"""
            assertEquals(XReadResult.Unavailable(XFailure.TEMPORARY, "twscrapeの1日の上限（30件）に達した"), failure())

            response = """{"failure":"PERMANENT","message":"FxTwitterで読めない（HTTP 404。削除されたか、非公開）"}"""
            assertEquals(XFailure.PERMANENT, failure().reason)
        }

    @Test
    fun withoutTheServerChosenOrSyncSetUpNothingIsSent() =
        runTest {
            settings = XSettings(enabled = false, source = XSource.SERVER)
            assertEquals(XFailure.NOT_CONFIGURED, failure().reason)
            settings = XSettings(enabled = true, bearerToken = "token-1", source = XSource.X_API)
            assertEquals(XFailure.NOT_CONFIGURED, failure().reason)
            settings = XSettings(enabled = true, source = XSource.SERVER)
            sync = null
            assertEquals(XFailure.NOT_CONFIGURED, failure().reason)

            assertTrue(requests.isEmpty())
        }

    @Test
    fun aRefusedServiceTokenAndAServerThatCannotReadPostsArePermanent() =
        runTest {
            listOf(HttpStatusCode.Found, HttpStatusCode.Unauthorized, HttpStatusCode.Forbidden).forEach {
                status = it
                val failure = failure()
                assertEquals(XFailure.PERMANENT, failure.reason, it.toString())
                assertTrue("Client ID" in failure.message, failure.message)
            }
            status = HttpStatusCode.NotFound
            assertEquals(XFailure.PERMANENT, failure().reason)
        }

    @Test
    fun anUnreachableServerIsTemporary() =
        runTest {
            listOf(HttpStatusCode.InternalServerError, HttpStatusCode.BadGateway, HttpStatusCode.fromValue(530)).forEach {
                status = it
                assertEquals(XFailure.TEMPORARY, failure().reason, it.toString())
            }
            status = HttpStatusCode.OK
            failWith = IOException("network down")
            assertEquals(XFailure.TEMPORARY, failure().reason)
        }

    @Test
    fun aServerThatTakesTooLongIsTemporary() =
        runTest {
            failWith =
                io.ktor.client.plugins
                    .HttpRequestTimeoutException("https://quik.example.com/api/x/posts/123", 90_000L)

            assertEquals(XFailure.TEMPORARY, failure().reason)
        }

    @Test
    fun anAnswerOfAnotherShapeIsPermanent() =
        runTest {
            listOf("<html>", """{"post":{"id":"123"}}""", """{"failure":"LATER","message":"x"}""", "[]").forEach {
                response = it
                assertEquals(XFailure.PERMANENT, failure().reason, it)
            }
        }

    @Test
    fun anIdThatIsNotANumberIsNeverSent() =
        runTest {
            assertIs<XReadResult.Unavailable>(reader.read("12/../x"))

            assertTrue(requests.isEmpty())
        }
}
