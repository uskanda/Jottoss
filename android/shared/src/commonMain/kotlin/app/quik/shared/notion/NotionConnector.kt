package app.quik.shared.notion

import app.quik.shared.delivery.AttachmentSupport
import app.quik.shared.delivery.Connector
import app.quik.shared.delivery.SendResult
import app.quik.shared.delivery.classifyHttpStatus
import app.quik.shared.model.Attachment
import app.quik.shared.model.Delivery
import app.quik.shared.model.DestinationConfig
import app.quik.shared.model.Memo
import app.quik.shared.model.NotionTarget
import app.quik.shared.model.Secrets
import app.quik.shared.model.extractUrls
import app.quik.shared.model.label
import app.quik.shared.webhook.FileReader
import io.ktor.client.HttpClient
import io.ktor.client.request.HttpRequestBuilder
import io.ktor.client.request.forms.MultiPartFormDataContent
import io.ktor.client.request.forms.formData
import io.ktor.client.request.header
import io.ktor.client.request.request
import io.ktor.client.request.setBody
import io.ktor.client.statement.HttpResponse
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentType
import io.ktor.http.Headers
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpMethod
import io.ktor.http.content.ByteArrayContent
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import kotlin.time.Instant

/**
 * Writes a memo to Notion: appended to a page, or as a new row of a data source (notion-destination spec).
 * Attachments are uploaded first and the content is written in one last request, so a retry repeats content only
 * when the answer to that request was lost.
 */
class NotionConnector(
    private val client: HttpClient,
    private val files: FileReader,
) : Connector {
    /** A request failed; [result] is what the send reports. */
    private class Failed(
        val result: SendResult,
    ) : Exception()

    override val attachmentSupport = AttachmentSupport(maxBytes = MAX_ATTACHMENT_BYTES)

    override suspend fun send(
        delivery: Delivery,
        memo: Memo,
        attachments: List<Attachment>,
        config: DestinationConfig,
        secrets: Secrets,
    ): SendResult {
        require(config is DestinationConfig.Notion)
        val token = secrets.values[NOTION_TOKEN]
        if (token.isNullOrBlank()) return SendResult.Permanent("トークンが保存されていない")
        attachments.firstOrNull { it.sizeBytes > MAX_ATTACHMENT_BYTES }?.let {
            return SendResult.Permanent("添付「${it.fileName}」が20MBを超えている")
        }
        return try {
            val uploads = attachments.map { it to upload(token, it) }
            write(token, config, memo, blocks(memo, uploads, config))
            SendResult.Success
        } catch (e: Failed) {
            e.result
        } catch (e: Exception) {
            if (e is CancellationException) throw e
            SendResult.Retryable("通信に失敗: ${e.message ?: e::class.simpleName}")
        }
    }

    /** Uploads one attachment and returns the id of the file upload. */
    private suspend fun upload(
        token: String,
        attachment: Attachment,
    ): String {
        val bytes =
            try {
                files.read(attachment.path)
            } catch (e: Exception) {
                if (e is CancellationException) throw e
                throw Failed(SendResult.Permanent("添付を読み込めない: ${e.message}"))
            }
        val id = id(call(token, HttpMethod.Post, "$BASE/file_uploads", JsonObject(emptyMap())))
        val form =
            MultiPartFormDataContent(
                formData {
                    append(
                        "file",
                        bytes,
                        Headers.build {
                            append(HttpHeaders.ContentType, attachment.mimeType)
                            append(HttpHeaders.ContentDisposition, "filename=\"${attachment.fileName.replace("\"", "")}\"")
                        },
                    )
                },
            )
        check(
            client.request("$BASE/file_uploads/$id/send") {
                notion(token, HttpMethod.Post)
                setBody(form)
            },
        )
        return id
    }

    private suspend fun write(
        token: String,
        config: DestinationConfig.Notion,
        memo: Memo,
        blocks: List<JsonObject>,
    ) {
        val batches = blocks.chunked(MAX_BLOCKS)
        val parent =
            when (config.target) {
                NotionTarget.PAGE -> {
                    append(token, config.targetId, batches.first())
                    config.targetId
                }
                NotionTarget.DATA_SOURCE -> {
                    val page =
                        buildJsonObject {
                            putJsonObject("parent") {
                                put("type", "data_source_id")
                                put("data_source_id", config.targetId)
                            }
                            putJsonObject("properties") {
                                putJsonObject(config.titleProperty) {
                                    putJsonArray("title") { add(richText(title(memo))) }
                                }
                            }
                            putJsonArray("children") { batches.first().forEach { add(it) } }
                        }
                    id(call(token, HttpMethod.Post, "$BASE/pages", page))
                }
            }
        batches.drop(1).forEach { append(token, parent, it) }
    }

    private suspend fun append(
        token: String,
        blockId: String,
        blocks: List<JsonObject>,
    ) {
        call(
            token,
            HttpMethod.Patch,
            "$BASE/blocks/$blockId/children",
            buildJsonObject { putJsonArray("children") { blocks.forEach { add(it) } } },
        )
    }

    /** Sends JSON and returns the response body; throws [Failed] unless the status is 2xx. */
    private suspend fun call(
        token: String,
        method: HttpMethod,
        url: String,
        body: JsonObject,
    ): String =
        check(
            client.request(url) {
                notion(token, method)
                setBody(ByteArrayContent(body.toString().encodeToByteArray(), ContentType.Application.Json))
            },
        )

    private fun HttpRequestBuilder.notion(
        token: String,
        method: HttpMethod,
    ) {
        this.method = method
        header(HttpHeaders.Authorization, "Bearer $token")
        header("Notion-Version", API_VERSION)
    }

    private suspend fun check(response: HttpResponse): String {
        val code = response.status.value
        if (code in 200..299) return response.bodyAsText()
        throw Failed(
            when {
                // A conflict is temporary at Notion, unlike the general rule of classifyHttpStatus.
                code == 409 -> SendResult.Retryable("HTTP $code")
                else ->
                    when (val result = classifyHttpStatus(code)) {
                        is SendResult.Permanent -> SendResult.Permanent(result.reason + hint(code))
                        else -> result
                    }
            },
        )
    }

    private fun hint(code: Int): String =
        when (code) {
            401, 403 -> "（トークンが正しくないか、連携に内容を追加する権限がない）"
            404 -> "（書き込み先を連携に共有しているか確かめる）"
            else -> ""
        }

    private fun id(responseBody: String): String =
        runCatching { (Json.parseToJsonElement(responseBody) as JsonObject)["id"] as JsonPrimitive }
            .getOrNull()
            ?.content
            ?: throw Failed(SendResult.Retryable("Notionの応答にidがない"))

    /** The first line that is not blank; the row's title in a data source. */
    private fun title(memo: Memo): String =
        memo.body
            .lineSequence()
            .map { it.trim() }
            .firstOrNull { it.isNotEmpty() }
            ?.let { pieces(it).first() }
            ?: NO_BODY

    /** The blocks of one memo, in the order the notion-destination spec gives. */
    private fun blocks(
        memo: Memo,
        uploads: List<Pair<Attachment, String>>,
        config: DestinationConfig.Notion,
    ): List<JsonObject> =
        buildList {
            if (config.target == NotionTarget.PAGE) add(buildJsonObject { block("divider") {} })
            val body = memo.body.trim()
            val inTitle = config.target == NotionTarget.DATA_SOURCE && body == title(memo)
            if (body.isNotEmpty() && !inTitle) pieces(body).forEach { add(paragraph(it)) }
            extractUrls(memo.body).forEach { url -> add(buildJsonObject { block("bookmark") { put("url", url) } }) }
            val source = "記録元: " + memo.entryPoint.label() + (memo.sourceApp?.let { "（$it）" } ?: "")
            add(paragraph(source + " / 記録日時: " + Instant.fromEpochMilliseconds(memo.createdAtEpochMillis)))
            uploads.forEach { (attachment, uploadId) ->
                // The documentation does not show a pdf block that takes a file upload, so a PDF is a file block.
                val type = if (attachment.mimeType.startsWith("image/")) "image" else "file"
                add(
                    buildJsonObject {
                        block(type) {
                            put("type", "file_upload")
                            putJsonObject("file_upload") { put("id", uploadId) }
                        }
                    },
                )
            }
        }

    private fun JsonObjectBuilder.block(
        type: String,
        content: JsonObjectBuilder.() -> Unit,
    ) {
        put("object", "block")
        put("type", type)
        putJsonObject(type, content)
    }

    private fun paragraph(text: String): JsonObject =
        buildJsonObject {
            block("paragraph") { putJsonArray("rich_text") { add(richText(text)) } }
        }

    private fun richText(text: String): JsonObject =
        buildJsonObject {
            put("type", "text")
            putJsonObject("text") { put("content", text) }
        }

    /** Cuts text into pieces Notion accepts as one rich text element, without splitting a surrogate pair. */
    private fun pieces(text: String): List<String> =
        buildList {
            var start = 0
            while (start < text.length) {
                var end = minOf(start + MAX_TEXT_LENGTH, text.length)
                if (end < text.length && text[end - 1].isHighSurrogate()) end--
                add(text.substring(start, end))
                start = end
            }
        }

    companion object {
        const val API_VERSION = "2026-12-01"
        const val MAX_ATTACHMENT_BYTES = 20L * 1024 * 1024
        private const val BASE = "https://api.notion.com/v1"
        private const val MAX_BLOCKS = 100
        private const val MAX_TEXT_LENGTH = 2000
        private const val NO_BODY = "Jottossのメモ"
    }
}
