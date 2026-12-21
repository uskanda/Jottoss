package app.quik.shared.webhook

import app.quik.shared.model.DestinationConfig
import app.quik.shared.model.Secrets
import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.http.HttpStatusCode
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class WebhookSettingsTest {
    @Test
    fun httpsUrlWithANameIsValid() {
        assertTrue(validateWebhook("画像の保存", "https://hooks.example.com/in", listOf("Authorization")).isEmpty())
    }

    @Test
    fun httpUrlIsRejected() {
        assertEquals(listOf(WebhookError.NotHttps), validateWebhook("画像", "http://hooks.example.com/in", emptyList()))
    }

    @Test
    fun malformedUrlAndBlankNamesAreRejected() {
        val errors = validateWebhook(" ", "https://", listOf(" "))
        assertTrue(WebhookError.BlankName in errors)
        assertTrue(WebhookError.InvalidUrl in errors)
        assertTrue(WebhookError.BlankHeaderName in errors)
    }

    @Test
    fun testSendReportsTheStatusCode() =
        runTest {
            var body = ""
            val client =
                HttpClient(
                    MockEngine { request ->
                        body = (request.body as io.ktor.http.content.OutgoingContent.ByteArrayContent).bytes().decodeToString()
                        respond("", HttpStatusCode.OK)
                    },
                )
            val result =
                WebhookConnector(client) { ByteArray(0) }
                    .testSend(DestinationConfig.Webhook("https://hooks.example.com/in"), Secrets(), nowMillis = 0)

            assertEquals(200, result.statusCode)
            assertTrue(result.success)
            assertNull(result.error)
            assertTrue("試験送信" in body, body)
        }

    @Test
    fun testSendReportsAFailure() =
        runTest {
            val client = HttpClient(MockEngine { respond("", HttpStatusCode.Unauthorized) })
            val result =
                WebhookConnector(client) { ByteArray(0) }
                    .testSend(DestinationConfig.Webhook("https://hooks.example.com/in"), Secrets(), nowMillis = 0)

            assertEquals(401, result.statusCode)
            assertTrue(!result.success)
        }
}
