package app.quik.shared.task

import app.quik.shared.sync.HttpSyncApi
import app.quik.shared.sync.SyncSettings
import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.client.plugins.HttpTimeout
import io.ktor.client.request.HttpRequestData
import io.ktor.http.HttpMethod
import io.ktor.http.HttpStatusCode
import io.ktor.http.content.OutgoingContent
import io.ktor.http.headersOf
import kotlinx.coroutines.test.runTest
import kotlinx.io.IOException
import kotlinx.serialization.json.Json
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class HttpTaskApiTest {
    private var settings: SyncSettings? = SyncSettings("https://jottoss.example.com", "id.access", "secret-value")
    private val requests = mutableListOf<HttpRequestData>()

    private fun api(
        body: String,
        status: HttpStatusCode = HttpStatusCode.OK,
        fail: Boolean = false,
    ) = HttpTaskApi(
        HttpClient(
            MockEngine { request ->
                requests += request
                if (fail) throw IOException("network down")
                respond(body, status, headersOf("Content-Type", "application/json"))
            },
        ) {
            followRedirects = false
            install(HttpTimeout)
        },
    ) { settings }

    private fun sent() =
        Json.parseToJsonElement(
            (requests.single().body as OutgoingContent.ByteArrayContent).bytes().decodeToString(),
        )

    private fun json(text: String) = Json.parseToJsonElement(text)

    @Test
    fun todayReadsTheActiveTasksAndTheDormantCount() =
        runTest {
            val list = api("""{"tasks":[$TASK],"dormant_count":3}""").today()

            val request = requests.single()
            assertEquals(HttpMethod.Get, request.method)
            assertEquals("https://jottoss.example.com/api/tasks", request.url.toString())
            assertEquals("id.access", request.headers[HttpSyncApi.CLIENT_ID])
            assertEquals("secret-value", request.headers[HttpSyncApi.CLIENT_SECRET])
            assertEquals(3, list.dormantCount)
            val task = list.tasks.single()
            assertEquals("牛乳を買う", task.title)
            assertEquals(TaskStatus.ACTIVE, task.status)
            assertEquals("2026-12-31", task.hardDue)
            assertEquals(listOf("家"), task.tags)
        }

    @Test
    fun addSendsTheIdTheDeviceChose() =
        runTest {
            api("""{"task":$TASK}""", HttpStatusCode.Created).add("01JFAKE", "牛乳を買う", null)

            assertEquals(HttpMethod.Post, requests.single().method)
            assertEquals("/api/tasks", requests.single().url.encodedPath)
            assertEquals(json("""{"id":"01JFAKE","title":"牛乳を買う","memo":null}"""), sent())
        }

    @Test
    fun completingSendsTheStatusOnly() =
        runTest {
            api("""{"task":$TASK}""").move("01JTASK", TaskStatus.DONE)

            assertEquals(HttpMethod.Patch, requests.single().method)
            assertEquals("/api/tasks/01JTASK", requests.single().url.encodedPath)
            assertEquals(json("""{"status":"done"}"""), sent())
        }

    @Test
    fun editingSendsEveryFieldSoThatAClearedOneIsCleared() =
        runTest {
            api("""{"task":$TASK}""").edit("01JTASK", TaskEdit("牛乳", memo = null, hardDue = "2027-01-01", softTarget = null))

            assertEquals(json("""{"title":"牛乳","memo":null,"hard_due":"2027-01-01","soft_target":null}"""), sent())
        }

    @Test
    fun aMemoBecomesATaskWithoutSendingATitleThatIsNotThere() =
        runTest {
            val made = api("""{"task":$TASK,"created":false}""").fromMemo("memo-1", title = null)

            assertEquals(HttpMethod.Post, requests.single().method)
            assertEquals("/api/memos/memo-1/task", requests.single().url.encodedPath)
            assertEquals(json("{}"), sent())
            assertFalse(made.created)

            requests.clear()
            api("""{"task":$TASK,"created":true}""").fromMemo("memo-1", title = "写真を整理")
            assertEquals(json("""{"title":"写真を整理"}"""), sent())
        }

    @Test
    fun aTaskGoesBackToAMemoByItsId() =
        runTest {
            val memo =
                """{"id":"m1","body":"写真を整理","createdAt":4102444800000,"updatedAt":4102444800000,"entryPoint":"WEB","evaluated":false}"""
            val moved = api("""{"memo":$memo,"created":false}""").toMemo("task 1")

            assertEquals(HttpMethod.Post, requests.single().method)
            assertEquals("/api/tasks/task%201/memo", requests.single().url.encodedPath)
            assertEquals(TaskMemo("m1", created = false), moved)
        }

    @Test
    fun searchSendsTheWordAndReadsBothKindsNewestFirst() =
        runTest {
            val memo =
                """{"id":"m1","body":"牛乳のメモ","createdAt":4102444800000,"updatedAt":4102444800000,"entryPoint":"APP","evaluated":true}"""
            val answer = api("""{"tasks":[$TASK],"memos":[$memo]}""").search("牛乳 & 卵")

            assertEquals("/api/search", requests.single().url.encodedPath)
            assertEquals("牛乳 & 卵", requests.single().url.parameters["q"])
            val hits = answer.hits()
            assertEquals(2, hits.size)
            assertTrue(hits[0] is SearchHit.OfMemo)
            assertEquals(1_766_275_200_000, hits[1].createdAtMillis)
        }

    @Test
    fun theReviewIsAskedAboutWithoutStartingIt() =
        runTest {
            assertTrue(api("""{"pending":true}""").reviewPending())
            assertEquals("/api/review/pending", requests.single().url.encodedPath)
        }

    @Test
    fun everyFailureHasItsKind() =
        runTest {
            suspend fun failure(api: TaskApi) = assertFailsWith<TaskException> { api.today() }

            assertEquals(TaskFailure.OFFLINE, failure(api("", fail = true)).failure)
            // Access answers a wrong service token with 403 or a redirect to its sign-in page.
            for (status in listOf(HttpStatusCode.Unauthorized, HttpStatusCode.Forbidden, HttpStatusCode.Found)) {
                assertEquals(TaskFailure.AUTH, failure(api("", status)).failure)
            }
            assertEquals(TaskFailure.SERVER, failure(api("<html>sign in</html>")).failure)
            assertEquals(TaskFailure.SERVER, failure(api("oops", HttpStatusCode.ServiceUnavailable)).failure)
            val refused = failure(api("""{"error":"title は空にできない"}""", HttpStatusCode.BadRequest))
            assertEquals(TaskFailure.SERVER, refused.failure)
            assertTrue(refused.message!!.contains("title は空にできない"), refused.message)
        }

    @Test
    fun withoutSyncSettingsNothingIsSent() =
        runTest {
            settings = null
            assertEquals(TaskFailure.NOT_CONFIGURED, assertFailsWith<TaskException> { api("{}").today() }.failure)
            assertTrue(requests.isEmpty())
        }

    private companion object {
        const val TASK =
            """{"id":"01JTASK","title":"牛乳を買う","memo":null,"status":"active","hard_due":"2026-12-31","soft_target":null,""" +
                """"project_id":null,"tags":["家"],"suggested_tags":[],"source_memo_id":null,""" +
                """"last_touched_at":"2025-12-21T00:00:00.000Z","created_at":"2025-12-21T00:00:00.000Z","updated_at":"2025-12-21T00:00:00.000Z"}"""
    }
}
