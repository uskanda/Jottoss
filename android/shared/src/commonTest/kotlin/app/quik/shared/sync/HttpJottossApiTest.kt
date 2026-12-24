package app.quik.shared.sync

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
import kotlinx.serialization.json.JsonElement
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class HttpJottossApiTest {
    private var settings: SyncSettings? = SyncSettings("https://jottoss.example.com", "id.access", "secret-value")
    private val requests = mutableListOf<HttpRequestData>()

    private fun api(
        body: String,
        status: HttpStatusCode = HttpStatusCode.OK,
        fail: Boolean = false,
    ) = HttpJottossApi(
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

    private fun sent(): JsonElement =
        Json.parseToJsonElement((requests.single().body as OutgoingContent.ByteArrayContent).bytes().decodeToString())

    private fun json(text: String) = Json.parseToJsonElement(text)

    @Test
    fun createMemoSendsTheDevicesIdTimeAndEntryPointWithTheServiceToken() =
        runTest {
            val memo = api("""{"memo":$MEMO}""").createMemo("m1", "本文", "SHARE", "com.example", 42)

            val request = requests.single()
            assertEquals(HttpMethod.Post, request.method)
            assertEquals("https://jottoss.example.com/api/memos", request.url.toString())
            assertEquals("id.access", request.headers[HttpJottossApi.CLIENT_ID])
            assertEquals("secret-value", request.headers[HttpJottossApi.CLIENT_SECRET])
            assertEquals(
                json("""{"id":"m1","body":"本文","entryPoint":"SHARE","sourceApp":"com.example","createdAt":42}"""),
                sent(),
            )
            assertEquals(listOf("買い物"), memo.tags)
        }

    @Test
    fun editMemoSendsOnlyTheFieldsGiven() =
        runTest {
            api("""{"memo":$MEMO}""").editMemo("m1", archived = true)

            assertEquals(HttpMethod.Patch, requests.single().method)
            assertEquals("https://jottoss.example.com/api/memos/m1", requests.single().url.toString())
            assertEquals(json("""{"archived":true}"""), sent())
        }

    @Test
    fun memoToTaskSendsTheTaskIdAndArchivesTheMemo() =
        runTest {
            val made = api("""{"task":$TASK,"created":true}""").memoToTask("m1", "01JTASK", title = null)

            assertEquals("https://jottoss.example.com/api/memos/m1/task", requests.single().url.toString())
            assertEquals(json("""{"id":"01JTASK","archive":true}"""), sent())
            assertEquals("01JTASK", made.task.id)
            assertTrue(made.created)
        }

    @Test
    fun pullAsksForTheChangesAfterTheCursorAndSendsNone() =
        runTest {
            val answer = api("""{"cursor":9,"changes":[$MEMO]}""").pull(3)

            assertEquals("https://jottoss.example.com/api/sync", requests.single().url.toString())
            assertEquals(json("""{"cursor":3,"changes":[]}"""), sent())
            assertEquals(9, answer.cursor)
            assertEquals("m1", answer.changes.single().id)
        }

    @Test
    fun anUploadForADeletedMemoIsNotAnError() =
        runTest {
            val stored = api("""{"error":"メモは削除されている"}""", HttpStatusCode.Conflict).upload("a1", "m1", "a.png", "image/png", byteArrayOf(1))

            assertFalse(stored)
            assertEquals(HttpMethod.Put, requests.single().method)
            assertEquals("https://jottoss.example.com/api/attachments/a1?memoId=m1&fileName=a.png", requests.single().url.toString())
        }

    @Test
    fun failuresSayWhetherSendingAgainMayWork() =
        runTest {
            suspend fun failure(
                status: HttpStatusCode,
                fail: Boolean = false,
            ) = assertFailsWith<ApiException> { api("""{"error":"理由"}""", status, fail).deleteMemo("m1") }

            assertEquals(ApiFailure.OFFLINE, failure(HttpStatusCode.OK, fail = true).failure)
            assertEquals(ApiFailure.AUTH, failure(HttpStatusCode.Found).failure)
            assertEquals(ApiFailure.GONE, failure(HttpStatusCode.NotFound).failure)
            assertEquals(ApiFailure.SERVER, failure(HttpStatusCode.ServiceUnavailable).failure)
            assertEquals(ApiFailure.SERVER, failure(HttpStatusCode.TooManyRequests).failure)
            val refused = failure(HttpStatusCode.BadRequest)
            assertEquals(ApiFailure.REFUSED, refused.failure)
            assertFalse(refused.failure.transient)
            assertTrue(refused.message!!.contains("理由"), refused.message)
        }

    @Test
    fun withoutServerSettingsNothingIsSent() =
        runTest {
            settings = null
            assertEquals(ApiFailure.NOT_CONFIGURED, assertFailsWith<ApiException> { api("{}").today() }.failure)
            assertTrue(requests.isEmpty())
        }

    private companion object {
        const val MEMO =
            """{"id":"m1","body":"本文","createdAt":1,"updatedAt":2,"entryPoint":"SHARE","sourceApp":null,"evaluated":true,""" +
                """"archivedAt":null,"deletedAt":null,"attachments":[],"deliveries":[],"tags":["買い物"]}"""
        const val TASK =
            """{"id":"01JTASK","title":"牛乳を買う","memo":null,"status":"active","hard_due":null,"soft_target":null,""" +
                """"project_id":null,"tags":[],"suggested_tags":[],"source_memo_id":"m1",""" +
                """"last_touched_at":"2025-12-21T00:00:00.000Z","created_at":"2025-12-21T00:00:00.000Z","updated_at":"2025-12-21T00:00:00.000Z"}"""
    }
}
