package app.quik.shared.sync

import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.client.request.HttpRequestData
import io.ktor.http.HttpMethod
import io.ktor.http.HttpStatusCode
import io.ktor.http.content.OutgoingContent
import io.ktor.http.headersOf
import kotlinx.coroutines.test.runTest
import kotlinx.io.IOException
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class HttpSyncApiTest {
    private val settings = SyncSettings("https://quik.example.com", "id.access", "secret-value")
    private val requests = mutableListOf<HttpRequestData>()

    private fun api(
        status: HttpStatusCode = HttpStatusCode.OK,
        body: String = """{"cursor":7,"changes":[]}""",
        fail: Boolean = false,
    ) = HttpSyncApi(
        HttpClient(
            MockEngine { request ->
                requests += request
                if (fail) throw IOException("network down")
                respond(body, status, headersOf("Content-Type", "application/json"))
            },
        ) { followRedirects = false },
        settings,
    )

    private val memo = MemoDto("m1", "本文", 1, 2, "APP", evaluated = true)

    @Test
    fun syncPostsTheChangesWithTheServiceToken() =
        runTest {
            val response = api(body = ANSWER).sync(SyncRequest(3, listOf(memo)))

            val request = requests.single()
            assertEquals(HttpMethod.Post, request.method)
            assertEquals("https://quik.example.com/api/sync", request.url.toString())
            assertEquals("id.access", request.headers[HttpSyncApi.CLIENT_ID])
            assertEquals("secret-value", request.headers[HttpSyncApi.CLIENT_SECRET])
            val sent = (request.body as OutgoingContent.ByteArrayContent).bytes().decodeToString()
            assertEquals(SyncRequest(3, listOf(memo)), SyncJson.decodeFromString(SyncRequest.serializer(), sent))

            assertEquals(7, response.cursor)
            assertEquals("WEB", response.changes.single().entryPoint)
            assertTrue(
                response.changes
                    .single()
                    .attachments
                    .single()
                    .stored,
            )
        }

    @Test
    fun aRefusalByAccessIsReportedAsAnAuthenticationFailure() =
        runTest {
            // Access answers a wrong service token with 403 or a redirect to its sign-in page.
            for (status in listOf(HttpStatusCode.Unauthorized, HttpStatusCode.Forbidden, HttpStatusCode.Found)) {
                val error = assertFailsWith<SyncException> { api(status).sync(SyncRequest(0, emptyList())) }
                assertTrue(error.message!!.contains("認証で拒否されました"), error.message)
            }
        }

    @Test
    fun serverErrorsNetworkErrorsAndUnreadableAnswersFail() =
        runTest {
            assertTrue(
                assertFailsWith<SyncException> {
                    api(HttpStatusCode.ServiceUnavailable).sync(SyncRequest(0, emptyList()))
                }.message!!.contains("503"),
            )
            assertTrue(assertFailsWith<SyncException> { api(fail = true).sync(SyncRequest(0, emptyList())) }.message!!.contains("通信できません"))
            assertFailsWith<SyncException> { api(body = "<html>sign in</html>").sync(SyncRequest(0, emptyList())) }
        }

    @Test
    fun uploadPutsTheFileAndTellsWhenTheMemoIsGone() =
        runTest {
            assertTrue(api().upload("a1", "m1", "写真 1.png", "image/png", byteArrayOf(1, 2, 3)))
            val request = requests.single()
            assertEquals(HttpMethod.Put, request.method)
            assertEquals("/api/attachments/a1", request.url.encodedPath)
            assertEquals("m1", request.url.parameters["memoId"])
            assertEquals("写真 1.png", request.url.parameters["fileName"])
            val body = request.body as OutgoingContent.ByteArrayContent
            assertEquals("image/png", body.contentType.toString())
            assertContentEquals(byteArrayOf(1, 2, 3), body.bytes())

            assertFalse(api(HttpStatusCode.Conflict).upload("a1", "m1", "a.png", "image/png", byteArrayOf(1)))
            assertFailsWith<SyncException> { api(HttpStatusCode.PayloadTooLarge).upload("a1", "m1", "a.png", "image/png", byteArrayOf(1)) }
        }

    @Test
    fun downloadReturnsTheBytes() =
        runTest {
            assertContentEquals("png-bytes".encodeToByteArray(), api(body = "png-bytes").download("a1"))
            assertEquals("https://quik.example.com/api/attachments/a1", requests.single().url.toString())
            assertFailsWith<SyncException> { api(HttpStatusCode.NotFound).download("a1") }
        }

    private companion object {
        /** What the server sends, with a field this version does not know. */
        val ANSWER =
            """
            {"cursor":7,"changes":[{
              "id":"w1","body":"Webから","createdAt":5,"updatedAt":5,"entryPoint":"WEB","sourceApp":null,
              "evaluated":false,"archivedAt":null,"deletedAt":null,
              "attachments":[{"id":"a1","mimeType":"image/png","fileName":"a.png","sizeBytes":3,"stored":true}],
              "deliveries":[],"future":1
            }]}
            """.trimIndent()
    }
}
