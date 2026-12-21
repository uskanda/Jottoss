package app.quik.shared.notion

import app.quik.shared.delivery.SendResult
import app.quik.shared.model.Attachment
import app.quik.shared.model.Delivery
import app.quik.shared.model.DeliveryStatus
import app.quik.shared.model.DestinationConfig
import app.quik.shared.model.EntryPoint
import app.quik.shared.model.Memo
import app.quik.shared.model.NotionTarget
import app.quik.shared.model.Secrets
import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.client.request.HttpRequestData
import io.ktor.client.request.forms.MultiPartFormDataContent
import io.ktor.http.HttpMethod
import io.ktor.http.HttpStatusCode
import io.ktor.http.content.OutgoingContent
import kotlinx.coroutines.test.runTest
import kotlinx.io.IOException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertTrue

class NotionConnectorTest {
    private val pageId = "598337872cf94fdf8782e53db20768a5"
    private val memo = Memo("memo-1", "打ち合わせ https://example.com/a", 1_700_000_000_000, EntryPoint.SHARE, "com.example.browser", true)
    private val image = Attachment("a1", "memo-1", "/files/a1.png", "image/png", "a1.png", 3)
    private val pdf = Attachment("a2", "memo-1", "/files/a2.pdf", "application/pdf", "a2.pdf", 4)
    private val delivery = Delivery("delivery-1", "memo-1", "dest", null, DeliveryStatus.PENDING)
    private val page = DestinationConfig.Notion(NotionTarget.PAGE, pageId)
    private val dataSource = DestinationConfig.Notion(NotionTarget.DATA_SOURCE, pageId, "名前")
    private val secrets = Secrets(mapOf(NOTION_TOKEN to "secret-123"))

    private val requests = mutableListOf<HttpRequestData>()
    private val readPaths = mutableListOf<String>()

    /** [statuses] answers the requests in order; the last one repeats. */
    private fun connector(
        vararg statuses: HttpStatusCode = arrayOf(HttpStatusCode.OK),
        fail: Boolean = false,
    ) = NotionConnector(
        HttpClient(
            MockEngine { request ->
                requests += request
                if (fail) throw IOException("network down")
                val status = statuses[minOf(requests.size, statuses.size) - 1]
                respond("""{"id":"obj-${requests.size}"}""", status)
            },
        ),
    ) { path ->
        readPaths += path
        byteArrayOf(1, 2, 3)
    }

    private fun json(request: HttpRequestData): JsonObject =
        Json.parseToJsonElement((request.body as OutgoingContent.ByteArrayContent).bytes().decodeToString()).jsonObject

    private fun types(children: List<JsonObject>): List<String> = children.map { it["type"]!!.jsonPrimitive.content }

    private fun children(request: HttpRequestData): List<JsonObject> = json(request)["children"]!!.jsonArray.map { it.jsonObject }

    private fun text(block: JsonObject): String =
        block["paragraph"]!!
            .jsonObject["rich_text"]!!
            .jsonArray
            .joinToString("") {
                it.jsonObject["text"]!!
                    .jsonObject["content"]!!
                    .jsonPrimitive.content
            }

    @Test
    fun appendsToThePageWithTheTokenAndTheApiVersion() =
        runTest {
            val result = connector().send(delivery, memo, emptyList(), page, secrets)

            assertIs<SendResult.Success>(result)
            val request = requests.single()
            assertEquals(HttpMethod.Patch, request.method)
            assertEquals("https://api.notion.com/v1/blocks/$pageId/children", request.url.toString())
            assertEquals("Bearer secret-123", request.headers["Authorization"])
            assertEquals("2026-12-01", request.headers["Notion-Version"])
        }

    @Test
    fun aPageGetsADividerTheBodyABookmarkAndTheSource() =
        runTest {
            connector().send(delivery, memo, emptyList(), page, secrets)

            val blocks = children(requests.single())
            assertEquals(listOf("divider", "paragraph", "bookmark", "paragraph"), types(blocks))
            assertEquals("打ち合わせ https://example.com/a", text(blocks[1]))
            assertEquals(
                "https://example.com/a",
                blocks[2]["bookmark"]!!
                    .jsonObject["url"]!!
                    .jsonPrimitive.content,
            )
            assertEquals("記録元: 共有画面（com.example.browser） / 記録日時: 2023-11-14T22:13:20Z", text(blocks[3]))
        }

    @Test
    fun aDataSourceGetsARowTitledWithTheFirstLine() =
        runTest {
            val twoLines = memo.copy(body = "旅行の準備\n宿を予約する")

            val result = connector().send(delivery, twoLines, emptyList(), dataSource, secrets)

            assertIs<SendResult.Success>(result)
            val request = requests.single()
            assertEquals(HttpMethod.Post, request.method)
            assertEquals("https://api.notion.com/v1/pages", request.url.toString())
            val body = json(request)
            assertEquals("data_source_id", body["parent"]!!.jsonObject["type"]!!.jsonPrimitive.content)
            assertEquals(pageId, body["parent"]!!.jsonObject["data_source_id"]!!.jsonPrimitive.content)
            val title =
                body["properties"]!!
                    .jsonObject["名前"]!!
                    .jsonObject["title"]!!
                    .jsonArray
                    .single()
                    .jsonObject["text"]!!
                    .jsonObject["content"]!!
                    .jsonPrimitive.content
            assertEquals("旅行の準備", title)
            val blocks = children(request)
            assertEquals(listOf("paragraph", "paragraph"), types(blocks))
            assertEquals("旅行の準備\n宿を予約する", text(blocks[0]))
        }

    @Test
    fun aRowWhoseTitleHoldsTheWholeBodyHasNoBodyParagraph() =
        runTest {
            connector().send(delivery, memo.copy(body = "牛乳を買う"), emptyList(), dataSource, secrets)

            assertEquals(listOf("paragraph"), types(children(requests.single())))
        }

    @Test
    fun aLongBodyIsSplitIntoParagraphsOf2000Characters() =
        runTest {
            connector().send(delivery, memo.copy(body = "あ".repeat(4500)), emptyList(), page, secrets)

            val blocks = children(requests.single())
            assertEquals(listOf("divider", "paragraph", "paragraph", "paragraph", "paragraph"), types(blocks))
            assertEquals(listOf(2000, 2000, 500), blocks.subList(1, 4).map { text(it).length })
        }

    @Test
    fun moreThan100BlocksGoInSeveralRequests() =
        runTest {
            val urls = (1..120).joinToString(" ") { "https://example.com/$it" }

            val result = connector().send(delivery, memo.copy(body = urls), emptyList(), dataSource, secrets)

            assertIs<SendResult.Success>(result)
            assertEquals(2, requests.size)
            assertEquals(100, children(requests[0]).size)
            // The rest is appended to the page the first request created.
            assertEquals(HttpMethod.Patch, requests[1].method)
            assertEquals("https://api.notion.com/v1/blocks/obj-1/children", requests[1].url.toString())
            assertEquals(23, children(requests[1]).size)
        }

    @Test
    fun attachmentsAreUploadedFirstAndPlacedAsImageAndFileBlocks() =
        runTest {
            val result = connector().send(delivery, memo, listOf(image, pdf), page, secrets)

            assertIs<SendResult.Success>(result)
            assertEquals(
                listOf(
                    "POST https://api.notion.com/v1/file_uploads",
                    "POST https://api.notion.com/v1/file_uploads/obj-1/send",
                    "POST https://api.notion.com/v1/file_uploads",
                    "POST https://api.notion.com/v1/file_uploads/obj-3/send",
                    "PATCH https://api.notion.com/v1/blocks/$pageId/children",
                ),
                requests.map { "${it.method.value} ${it.url}" },
            )
            assertEquals("{}", (requests[0].body as OutgoingContent.ByteArrayContent).bytes().decodeToString())
            assertIs<MultiPartFormDataContent>(requests[1].body)
            assertEquals(listOf("/files/a1.png", "/files/a2.pdf"), readPaths)
            val blocks = children(requests[4])
            assertEquals(listOf("divider", "paragraph", "bookmark", "paragraph", "image", "file"), types(blocks))
            val imageBlock = blocks[4]["image"]!!.jsonObject
            assertEquals("file_upload", imageBlock["type"]!!.jsonPrimitive.content)
            assertEquals("obj-1", imageBlock["file_upload"]!!.jsonObject["id"]!!.jsonPrimitive.content)
            assertEquals(
                "obj-3",
                blocks[5]["file"]!!
                    .jsonObject["file_upload"]!!
                    .jsonObject["id"]!!
                    .jsonPrimitive.content,
            )
        }

    @Test
    fun anAttachmentOver20MbFailsWithoutAnyRequest() =
        runTest {
            val big = pdf.copy(sizeBytes = 20L * 1024 * 1024 + 1)

            val result = connector().send(delivery, memo, listOf(image, big), page, secrets)

            assertIs<SendResult.Permanent>(result)
            assertTrue("20MB" in result.reason, result.reason)
            assertTrue(requests.isEmpty())
        }

    @Test
    fun aMissingTokenFailsWithoutAnyRequest() =
        runTest {
            val result = connector().send(delivery, memo, emptyList(), page, Secrets())

            assertIs<SendResult.Permanent>(result)
            assertTrue(requests.isEmpty())
        }

    @Test
    fun authorizationAndValidationFailuresAreNotRetried() =
        runTest {
            listOf(HttpStatusCode.Unauthorized, HttpStatusCode.Forbidden, HttpStatusCode.BadRequest).forEach { status ->
                val result = connector(status).send(delivery, memo, emptyList(), page, secrets)
                assertIs<SendResult.Permanent>(result, status.toString())
            }
        }

    @Test
    fun aTargetThatIsNotSharedFailsWithAHint() =
        runTest {
            val result = connector(HttpStatusCode.NotFound).send(delivery, memo, emptyList(), page, secrets)

            assertIs<SendResult.Permanent>(result)
            assertTrue("共有" in result.reason, result.reason)
        }

    @Test
    fun conflictsRateLimitsAndOverloadAreRetried() =
        runTest {
            listOf(HttpStatusCode.Conflict, HttpStatusCode.TooManyRequests, HttpStatusCode(529, "Overloaded"), HttpStatusCode.BadGateway)
                .forEach { status ->
                    val result = connector(status).send(delivery, memo, emptyList(), page, secrets)
                    assertIs<SendResult.Retryable>(result, status.toString())
                }
        }

    @Test
    fun aFailedUploadStopsBeforeTheContentIsWritten() =
        runTest {
            val result = connector(HttpStatusCode.OK, HttpStatusCode.ServiceUnavailable).send(delivery, memo, listOf(image), page, secrets)

            assertIs<SendResult.Retryable>(result)
            assertEquals(2, requests.size)
        }

    @Test
    fun aNetworkFailureIsRetried() =
        runTest {
            assertIs<SendResult.Retryable>(connector(fail = true).send(delivery, memo, emptyList(), page, secrets))
        }
}
