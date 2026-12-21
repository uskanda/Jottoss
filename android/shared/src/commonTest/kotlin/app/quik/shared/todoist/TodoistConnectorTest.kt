package app.quik.shared.todoist

import app.quik.shared.delivery.SendResult
import app.quik.shared.model.Attachment
import app.quik.shared.model.Delivery
import app.quik.shared.model.DeliveryStatus
import app.quik.shared.model.DestinationConfig
import app.quik.shared.model.EntryPoint
import app.quik.shared.model.Memo
import app.quik.shared.model.Secrets
import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.client.request.HttpRequestData
import io.ktor.http.HttpMethod
import io.ktor.http.HttpStatusCode
import io.ktor.http.content.OutgoingContent
import kotlinx.coroutines.test.runTest
import kotlinx.io.IOException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue

class TodoistConnectorTest {
    private val memo = Memo("memo-1", "打ち合わせ https://example.com/a", 1_700_000_000_000, EntryPoint.SHARE, "com.example.browser", true)
    private val image = Attachment("a1", "memo-1", "/files/a1.png", "image/png", "a1.png", 3)
    private val delivery = Delivery("delivery-1", "memo-1", "dest", null, DeliveryStatus.PENDING)
    private val config =
        DestinationConfig.Todoist(
            projectId = "6XGgm6PHrGgMpCFX",
            sectionId = "6fFPHV272WWh3gpW",
            labels = listOf("quik"),
            priority = 4,
        )
    private val secrets = Secrets(mapOf(TODOIST_API_TOKEN to "token-123"))

    private val requests = mutableListOf<HttpRequestData>()

    private fun connector(
        status: HttpStatusCode = HttpStatusCode.OK,
        fail: Boolean = false,
    ) = TodoistConnector(
        HttpClient(
            MockEngine { request ->
                requests += request
                if (fail) throw IOException("network down")
                respond("""{"id":"6XGgmFQrx44wfGHr"}""", status)
            },
        ),
    )

    private fun body(): JsonObject {
        val content = requests.single().body as OutgoingContent.ByteArrayContent
        return Json.parseToJsonElement(content.bytes().decodeToString()).jsonObject
    }

    private fun description(): List<String> = body()["description"]!!.jsonPrimitive.content.lines()

    @Test
    fun createsOneTaskWithTheBearerToken() =
        runTest {
            val result = connector().send(delivery, memo, emptyList(), config, secrets)

            assertIs<SendResult.Success>(result)
            val request = requests.single()
            assertEquals(HttpMethod.Post, request.method)
            assertEquals("https://api.todoist.com/api/v1/tasks", request.url.toString())
            assertEquals("Bearer token-123", request.headers["Authorization"])
            assertEquals(
                "application/json",
                request.body.contentType
                    .toString()
                    .substringBefore(';'),
            )
        }

    @Test
    fun sendsTheConfiguredProjectSectionLabelsAndPriority() =
        runTest {
            connector().send(delivery, memo, emptyList(), config, secrets)

            val json = body()
            assertEquals("6XGgm6PHrGgMpCFX", json["project_id"]!!.jsonPrimitive.content)
            assertEquals("6fFPHV272WWh3gpW", json["section_id"]!!.jsonPrimitive.content)
            assertEquals(listOf("quik"), json["labels"]!!.jsonArray.map { it.jsonPrimitive.content })
            assertEquals(4, json["priority"]!!.jsonPrimitive.int)
        }

    @Test
    fun leavesUnsetFieldsOutSoTodoistUsesItsDefaultProject() =
        runTest {
            connector().send(delivery, memo, emptyList(), DestinationConfig.Todoist(), secrets)

            val json = body()
            assertFalse("project_id" in json)
            assertFalse("section_id" in json)
            assertFalse("labels" in json)
            assertEquals(1, json["priority"]!!.jsonPrimitive.int)
        }

    @Test
    fun aOneLineBodyBecomesTheContentAndIsNotRepeated() =
        runTest {
            connector().send(
                delivery,
                memo.copy(body = "牛乳を買う", entryPoint = EntryPoint.APP, sourceApp = null),
                emptyList(),
                config,
                secrets,
            )

            assertEquals("牛乳を買う", body()["content"]!!.jsonPrimitive.content)
            assertEquals(listOf("記録元: アプリ本体", "記録日時: 2023-11-14T22:13:20Z"), description())
        }

    @Test
    fun theFirstLineBecomesTheContentAndTheWholeBodyGoesToTheDescription() =
        runTest {
            val twoLines = memo.copy(body = "\n旅行の準備\n宿を予約する\n", entryPoint = EntryPoint.WIDGET, sourceApp = null)

            connector().send(delivery, twoLines, emptyList(), config, secrets)

            assertEquals("旅行の準備", body()["content"]!!.jsonPrimitive.content)
            assertEquals(
                listOf("旅行の準備", "宿を予約する", "", "記録元: ウィジェット", "記録日時: 2023-11-14T22:13:20Z"),
                description(),
            )
        }

    @Test
    fun contentIsCutAtFiveHundredCharacters() =
        runTest {
            val long = "あ".repeat(600)

            connector().send(delivery, memo.copy(body = long), emptyList(), config, secrets)

            assertEquals("あ".repeat(500), body()["content"]!!.jsonPrimitive.content)
            assertEquals(long, description().first())
        }

    @Test
    fun descriptionCarriesUrlsSourceAndTime() =
        runTest {
            connector().send(delivery, memo, emptyList(), config, secrets)

            assertEquals("打ち合わせ https://example.com/a", body()["content"]!!.jsonPrimitive.content)
            assertEquals(
                listOf(
                    "URL: https://example.com/a",
                    "記録元: 共有画面（com.example.browser）",
                    "記録日時: 2023-11-14T22:13:20Z",
                ),
                description(),
            )
        }

    @Test
    fun attachmentsAreNotedButNotSent() =
        runTest {
            val pdf = Attachment("a2", "memo-1", "/files/a2.pdf", "application/pdf", "資料.pdf", 15L * 1024 * 1024)

            val result = connector().send(delivery, memo, listOf(image, pdf), config, secrets)

            assertIs<SendResult.Success>(result)
            assertEquals("添付: 2件（a1.png、資料.pdf）はJottossにあります", description().last())
            assertEquals(1, requests.size)
        }

    @Test
    fun aMemoWithoutABodyIsNamedAfterItsFirstAttachment() =
        runTest {
            connector().send(delivery, memo.copy(body = "  "), listOf(image), config, secrets)

            assertEquals("a1.png", body()["content"]!!.jsonPrimitive.content)
        }

    @Test
    fun authenticationFailuresArePermanentAndPointAtTheToken() =
        runTest {
            val unauthorized = connector(HttpStatusCode.Unauthorized).send(delivery, memo, emptyList(), config, secrets)
            val forbidden = connector(HttpStatusCode.Forbidden).send(delivery, memo, emptyList(), config, secrets)

            assertIs<SendResult.Permanent>(unauthorized)
            assertTrue("HTTP 401" in unauthorized.reason && "APIトークン" in unauthorized.reason, unauthorized.reason)
            assertIs<SendResult.Permanent>(forbidden)
            assertTrue("HTTP 403" in forbidden.reason && "APIトークン" in forbidden.reason, forbidden.reason)
        }

    @Test
    fun aRejectedRequestIsPermanentAndPointsAtTheIds() =
        runTest {
            val result = connector(HttpStatusCode.BadRequest).send(delivery, memo, emptyList(), config, secrets)

            assertIs<SendResult.Permanent>(result)
            assertTrue("HTTP 400" in result.reason && "プロジェクト" in result.reason, result.reason)
        }

    @Test
    fun rateLimitServerErrorAndNetworkFailureAreRetryable() =
        runTest {
            assertIs<SendResult.Retryable>(connector(HttpStatusCode.TooManyRequests).send(delivery, memo, emptyList(), config, secrets))
            assertIs<SendResult.Retryable>(connector(HttpStatusCode.ServiceUnavailable).send(delivery, memo, emptyList(), config, secrets))
            assertIs<SendResult.Retryable>(connector(fail = true).send(delivery, memo, emptyList(), config, secrets))
        }

    @Test
    fun aMissingTokenFailsWithoutARequest() =
        runTest {
            val result = connector().send(delivery, memo, emptyList(), config, Secrets())

            assertIs<SendResult.Permanent>(result)
            assertTrue("APIトークン" in result.reason, result.reason)
            assertNull(requests.firstOrNull())
        }
}
