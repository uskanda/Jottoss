package app.quik.shared.webhook

import app.quik.shared.delivery.Connector
import app.quik.shared.delivery.SendResult
import app.quik.shared.delivery.classifyHttpStatus
import app.quik.shared.model.Attachment
import app.quik.shared.model.Delivery
import app.quik.shared.model.DestinationConfig
import app.quik.shared.model.EntryPoint
import app.quik.shared.model.Memo
import app.quik.shared.model.Secrets
import app.quik.shared.model.extractUrls
import io.ktor.client.HttpClient
import io.ktor.client.request.header
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.http.ContentType
import io.ktor.http.content.ByteArrayContent
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlin.io.encoding.Base64
import kotlin.time.Instant

/** Reads an attachment file from the app's own storage. */
fun interface FileReader {
    fun read(path: String): ByteArray
}

/** Posts the memo as JSON to the destination URL (webhook-destination spec). */
class WebhookConnector(
    private val client: HttpClient,
    private val files: FileReader,
) : Connector {
    override suspend fun send(
        delivery: Delivery,
        memo: Memo,
        attachments: List<Attachment>,
        config: DestinationConfig,
        secrets: Secrets,
    ): SendResult {
        require(config is DestinationConfig.Webhook)
        val total = attachments.sumOf { it.sizeBytes }
        if (total > MAX_ATTACHMENT_BYTES) return SendResult.Permanent("添付の合計が10MBを超えている")
        val body =
            try {
                payload(memo, attachments).toString().encodeToByteArray()
            } catch (e: Exception) {
                if (e is CancellationException) throw e
                return SendResult.Permanent("添付を読み込めない: ${e.message}")
            }
        return try {
            classifyHttpStatus(post(config, secrets, delivery.id, body))
        } catch (e: Exception) {
            if (e is CancellationException) throw e
            SendResult.Retryable("通信に失敗: ${e.message ?: e::class.simpleName}")
        }
    }

    private suspend fun post(
        config: DestinationConfig.Webhook,
        secrets: Secrets,
        idempotencyKey: String,
        body: ByteArray,
    ): Int =
        client
            .post(config.url) {
                config.headerNames.forEach { name -> secrets.values[name]?.let { header(name, it) } }
                header(IDEMPOTENCY_KEY, idempotencyKey)
                setBody(ByteArrayContent(body, ContentType.Application.Json))
            }.status.value

    /** The JSON body (webhook-destination spec, "送る内容の形式"). */
    fun payload(
        memo: Memo,
        attachments: List<Attachment>,
    ): JsonObject =
        buildJsonObject {
            put("id", memo.id)
            put("text", memo.body)
            putJsonArray("urls") { extractUrls(memo.body).forEach { add(it) } }
            put("createdAt", Instant.fromEpochMilliseconds(memo.createdAtEpochMillis).toString())
            put("entryPoint", memo.entryPoint.name)
            put("sourceApp", memo.sourceApp?.let(::JsonPrimitive) ?: JsonPrimitive(null as String?))
            putJsonArray("attachments") {
                attachments.forEach { attachment ->
                    add(
                        buildJsonObject {
                            put("fileName", attachment.fileName)
                            put("mimeType", attachment.mimeType)
                            put("contentBase64", Base64.encode(files.read(attachment.path)))
                        },
                    )
                }
            }
        }

    /** Sends a test memo that is never stored (webhook-destination spec, "試験送信"). */
    suspend fun testSend(
        config: DestinationConfig.Webhook,
        secrets: Secrets,
        nowMillis: Long,
    ): TestSendResult {
        val memo = Memo("test-$nowMillis", "Jottossからの試験送信", nowMillis, EntryPoint.APP)
        val body = payload(memo, emptyList()).toString().encodeToByteArray()
        return try {
            val code = post(config, secrets, memo.id, body)
            TestSendResult(code, success = code in 200..299, error = null)
        } catch (e: Exception) {
            if (e is CancellationException) throw e
            TestSendResult(null, success = false, error = e.message ?: e::class.simpleName)
        }
    }

    companion object {
        const val MAX_ATTACHMENT_BYTES = 10L * 1024 * 1024
        const val IDEMPOTENCY_KEY = "Idempotency-Key"
    }
}
