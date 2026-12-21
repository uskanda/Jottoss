package app.quik.shared.delivery

import app.quik.shared.model.Attachment
import app.quik.shared.model.Delivery
import app.quik.shared.model.DestinationConfig
import app.quik.shared.model.Memo
import app.quik.shared.model.Secrets

/** The result of one send attempt. The connector decides whether a failure is worth retrying. */
sealed interface SendResult {
    data object Success : SendResult

    data class Retryable(
        val reason: String,
    ) : SendResult

    data class Permanent(
        val reason: String,
    ) : SendResult
}

/** Which attachments a connector can place (delivery spec, "受け付けない添付"). */
class AttachmentSupport(
    /** The largest single file the connector takes; null when it has no such limit. */
    val maxBytes: Long? = null,
    val accepts: (mimeType: String) -> Boolean = { true },
) {
    /** Why [attachment] cannot be sent, or null when it can. */
    fun refusal(attachment: Attachment): String? =
        when {
            !accepts(attachment.mimeType) -> "この転送先は添付「${attachment.fileName}」の種類を受け付けない"
            maxBytes != null && attachment.sizeBytes > maxBytes ->
                "添付「${attachment.fileName}」が上限の${maxBytes / (1024 * 1024)}MBを超えている"
            else -> null
        }

    companion object {
        val ALL = AttachmentSupport()
    }
}

/** Writes a memo to one kind of external service. */
interface Connector {
    /** Asked before every send; a memo with an attachment the connector cannot place is not sent at all. */
    val attachmentSupport: AttachmentSupport get() = AttachmentSupport.ALL

    suspend fun send(
        delivery: Delivery,
        memo: Memo,
        attachments: List<Attachment>,
        config: DestinationConfig,
        secrets: Secrets,
    ): SendResult
}

/** 2xx succeeds; 429 and 5xx are temporary; any other status is permanent (delivery spec). */
fun classifyHttpStatus(code: Int): SendResult =
    when (code) {
        in 200..299 -> SendResult.Success
        429, in 500..599 -> SendResult.Retryable("HTTP $code")
        else -> SendResult.Permanent("HTTP $code")
    }
