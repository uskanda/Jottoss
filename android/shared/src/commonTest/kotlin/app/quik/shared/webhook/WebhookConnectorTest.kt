package app.quik.shared.webhook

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
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.io.encoding.Base64
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue

class WebhookConnectorTest {
    private val memo = Memo("memo-1", "打ち合わせ https://example.com/a", 1_700_000_000_000, EntryPoint.SHARE, "com.example.browser", true)
    private val image = Attachment("a1", "memo-1", "/files/a1.png", "image/png", "a1.png", 3)
    private val delivery = Delivery("delivery-1", "memo-1", "dest", null, DeliveryStatus.PENDING)
    private val config = DestinationConfig.Webhook("https://hooks.example.com/in", listOf("Authorization"))
    private val secrets = Secrets(mapOf("Authorization" to "Bearer secret"))
    private val files = FileReader { byteArrayOf(1, 2, 3) }

    private var captured: HttpRequestData? = null

    private fun connector(
        status: HttpStatusCode = HttpStatusCode.OK,
        fail: Boolean = false,
    ) = WebhookConnector(
        HttpClient(
            MockEngine { request ->
                captured = request
                if (fail) throw IOException("network down")
                respond("", status)
            },
        ),
        files,
    )

    private fun body(): kotlinx.serialization.json.JsonObject {
        val content = captured!!.body as OutgoingContent.ByteArrayContent
        return Json.parseToJsonElement(content.bytes().decodeToString()).jsonObject
    }

    @Test
    fun postsTheMemoAsJson() =
        runTest {
            val result = connector().send(delivery, memo, listOf(image), config, secrets)

            assertIs<SendResult.Success>(result)
            val request = captured!!
            assertEquals(HttpMethod.Post, request.method)
            assertEquals("https://hooks.example.com/in", request.url.toString())
            assertEquals(
                "application/json",
                request.body.contentType
                    .toString()
                    .substringBefore(';'),
            )
            val json = body()
            assertEquals("memo-1", json["id"]!!.jsonPrimitive.content)
            assertEquals("打ち合わせ https://example.com/a", json["text"]!!.jsonPrimitive.content)
            assertEquals(listOf("https://example.com/a"), json["urls"]!!.jsonArray.map { it.jsonPrimitive.content })
            assertEquals("2023-11-14T22:13:20Z", json["createdAt"]!!.jsonPrimitive.content)
            assertEquals("SHARE", json["entryPoint"]!!.jsonPrimitive.content)
            assertEquals("com.example.browser", json["sourceApp"]!!.jsonPrimitive.content)
            val attachment = json["attachments"]!!.jsonArray.single().jsonObject
            assertEquals("a1.png", attachment["fileName"]!!.jsonPrimitive.content)
            assertEquals("image/png", attachment["mimeType"]!!.jsonPrimitive.content)
            assertEquals(Base64.encode(byteArrayOf(1, 2, 3)), attachment["contentBase64"]!!.jsonPrimitive.content)
        }

    @Test
    fun sendsConfiguredHeadersAndTheIdempotencyKey() =
        runTest {
            connector().send(delivery, memo, emptyList(), config, secrets)

            assertEquals("Bearer secret", captured!!.headers["Authorization"])
            assertEquals("delivery-1", captured!!.headers["Idempotency-Key"])
        }

    @Test
    fun successIsAny2xx() =
        runTest {
            assertIs<SendResult.Success>(connector(HttpStatusCode.NoContent).send(delivery, memo, emptyList(), config, secrets))
        }

    @Test
    fun serverErrorIsRetryableAndClientErrorIsPermanent() =
        runTest {
            assertIs<SendResult.Retryable>(
                connector(HttpStatusCode.ServiceUnavailable).send(delivery, memo, emptyList(), config, secrets),
            )
            assertIs<SendResult.Permanent>(connector(HttpStatusCode.Unauthorized).send(delivery, memo, emptyList(), config, secrets))
        }

    @Test
    fun networkFailureIsRetryable() =
        runTest {
            assertIs<SendResult.Retryable>(connector(fail = true).send(delivery, memo, emptyList(), config, secrets))
        }

    @Test
    fun attachmentsOverTenMegabytesFailWithoutARequest() =
        runTest {
            val pdf = Attachment("big", "memo-1", "/files/big.pdf", "application/pdf", "big.pdf", 15L * 1024 * 1024)

            val result = connector().send(delivery, memo, listOf(pdf), config, secrets)

            assertIs<SendResult.Permanent>(result)
            assertTrue("10MB" in result.reason, result.reason)
            assertNull(captured)
        }
}
