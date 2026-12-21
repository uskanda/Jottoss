package app.quik.shared.googledrive

import app.quik.shared.delivery.AttachmentSupport
import app.quik.shared.delivery.Connector
import app.quik.shared.delivery.SendResult
import app.quik.shared.delivery.classifyHttpStatus
import app.quik.shared.model.Attachment
import app.quik.shared.model.Delivery
import app.quik.shared.model.DestinationConfig
import app.quik.shared.model.Memo
import app.quik.shared.model.Secrets
import app.quik.shared.model.label
import app.quik.shared.webhook.FileReader
import io.ktor.client.HttpClient
import io.ktor.client.request.HttpRequestBuilder
import io.ktor.client.request.header
import io.ktor.client.request.parameter
import io.ktor.client.request.request
import io.ktor.client.request.setBody
import io.ktor.client.statement.HttpResponse
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpMethod
import io.ktor.http.content.ByteArrayContent
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import kotlin.time.Instant

/**
 * Puts a memo into a Google Drive folder as files: the body as one Markdown file, each attachment under its own name
 * (google-drive-destination spec). Every file carries the delivery id in its appProperties, so a retry finds what an
 * earlier attempt already placed and sends only the rest.
 */
class GoogleDriveConnector(
    private val client: HttpClient,
    private val files: FileReader,
    private val tokens: GoogleAccessTokenProvider,
) : Connector {
    /** A request failed; [result] is what the send reports and [code] the HTTP status, when there was one. */
    private class Failed(
        val result: SendResult,
        val code: Int? = null,
    ) : Exception()

    /** One file to place: [item] tells the body from each attachment in appProperties. */
    private class Item(
        val item: String,
        val name: String,
        val mimeType: String,
        val bytes: () -> ByteArray,
    )

    /** Folder ids found or created in this process, by folder name. */
    private val folderIds = mutableMapOf<String, String>()
    private val folderLock = Mutex()

    override val attachmentSupport = AttachmentSupport(maxBytes = MAX_ATTACHMENT_BYTES)

    override suspend fun send(
        delivery: Delivery,
        memo: Memo,
        attachments: List<Attachment>,
        config: DestinationConfig,
        secrets: Secrets,
    ): SendResult {
        require(config is DestinationConfig.GoogleDrive)
        attachments.firstOrNull { it.sizeBytes > MAX_ATTACHMENT_BYTES }?.let {
            return SendResult.Permanent("添付「${it.fileName}」が25MBを超えている")
        }
        val token =
            try {
                tokens.accessToken()
            } catch (e: Exception) {
                if (e is CancellationException) throw e
                return SendResult.Retryable("Googleのアクセストークンを得られない: ${e.message ?: e::class.simpleName}")
            } ?: return SendResult.Permanent("Googleの許可がない（転送先の画面で「Googleで許可する」を押す）")
        return try {
            val folderId = folderId(token, config.folderName)
            val placed = placedItems(token, delivery.id)
            items(memo, attachments).filter { it.item !in placed }.forEach { upload(token, folderId, delivery.id, it) }
            SendResult.Success
        } catch (e: Failed) {
            if (e.code == 401) tokens.invalidate(token)
            // The remembered folder may be gone; the next attempt looks for it again.
            if (e.code == 404) folderLock.withLock { folderIds.remove(config.folderName) }
            e.result
        } catch (e: Exception) {
            if (e is CancellationException) throw e
            SendResult.Retryable("通信に失敗: ${e.message ?: e::class.simpleName}")
        }
    }

    /** Finds the folder by name or creates it. The lock keeps two sends from creating it twice. */
    private suspend fun folderId(
        token: String,
        name: String,
    ): String =
        folderLock.withLock {
            folderIds[name]?.let { return@withLock it }
            val query = "mimeType = '$FOLDER_MIME' and name = '${escape(name)}' and trashed = false"
            val found = list(token, query, "files(id)").firstOrNull()?.let { it["id"] as? JsonPrimitive }?.content
            val id =
                found ?: id(
                    check(
                        client.request(FILES) {
                            drive(token, HttpMethod.Post)
                            json(
                                buildJsonObject {
                                    put("name", name)
                                    put("mimeType", FOLDER_MIME)
                                },
                            )
                        },
                    ),
                )
            folderIds[name] = id
            id
        }

    /** The items this delivery has already placed, read from the appProperties of its files. */
    private suspend fun placedItems(
        token: String,
        deliveryId: String,
    ): Set<String> {
        val query = "appProperties has { key='$DELIVERY_KEY' and value='${escape(deliveryId)}' } and trashed = false"
        return list(token, query, "files(id,appProperties)")
            .mapNotNull { ((it["appProperties"] as? JsonObject)?.get(ITEM_KEY) as? JsonPrimitive)?.content }
            .toSet()
    }

    private suspend fun list(
        token: String,
        query: String,
        fields: String,
    ): List<JsonObject> {
        val body =
            check(
                client.request(FILES) {
                    drive(token, HttpMethod.Get)
                    parameter("q", query)
                    parameter("fields", fields)
                    parameter("spaces", "drive")
                },
            )
        val parsed = runCatching { Json.parseToJsonElement(body) as? JsonObject }.getOrNull()
        return (parsed?.get("files") as? JsonArray).orEmpty().mapNotNull { it as? JsonObject }
    }

    private fun items(
        memo: Memo,
        attachments: List<Attachment>,
    ): List<Item> =
        buildList {
            if (memo.body.isNotBlank()) {
                add(Item(BODY_ITEM, markdownName(memo), "text/markdown") { markdown(memo).encodeToByteArray() })
            }
            attachments.forEach { attachment ->
                add(Item(attachment.id, attachment.fileName, attachment.mimeType) { files.read(attachment.path) })
            }
        }

    private fun markdownName(memo: Memo): String {
        val date = Instant.fromEpochMilliseconds(memo.createdAtEpochMillis).toString().take(10)
        val firstLine =
            memo.body
                .lineSequence()
                .map { it.trim() }
                .first { it.isNotEmpty() }
                .replace(Regex("[/\\\\]"), " ")
        val cut = firstLine.take(MAX_NAME_LENGTH).let { if (it.last().isHighSurrogate()) it.dropLast(1) else it }
        return "$date $cut.md"
    }

    private fun markdown(memo: Memo): String =
        buildString {
            append(memo.body.trim())
            append("\n\n---\n\n")
            append("記録元: " + memo.entryPoint.label() + (memo.sourceApp?.let { "（$it）" } ?: ""))
            append("\n記録日時: " + Instant.fromEpochMilliseconds(memo.createdAtEpochMillis))
            append("\n")
        }

    private suspend fun upload(
        token: String,
        folderId: String,
        deliveryId: String,
        item: Item,
    ) {
        val bytes =
            try {
                item.bytes()
            } catch (e: Exception) {
                if (e is CancellationException) throw e
                throw Failed(SendResult.Permanent("添付を読み込めない: ${e.message}"))
            }
        val metadata =
            buildJsonObject {
                put("name", item.name)
                putJsonArray("parents") { add(folderId) }
                putJsonObject("appProperties") {
                    put(DELIVERY_KEY, deliveryId)
                    put(ITEM_KEY, item.item)
                }
            }
        if (bytes.size <= MULTIPART_LIMIT_BYTES) {
            val boundary = "quik-$deliveryId-${item.item}".filter { it.isLetterOrDigit() || it == '-' }
            val head =
                "--$boundary\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n$metadata\r\n" +
                    "--$boundary\r\nContent-Type: ${item.mimeType}\r\n\r\n"
            val body = head.encodeToByteArray() + bytes + "\r\n--$boundary--\r\n".encodeToByteArray()
            check(
                client.request(UPLOAD) {
                    drive(token, HttpMethod.Post)
                    parameter("uploadType", "multipart")
                    setBody(ByteArrayContent(body, ContentType.parse("multipart/related; boundary=$boundary")))
                },
            )
        } else {
            // One PUT for the whole file: splitting and resuming are out of scope (add-connectors design.md).
            val session =
                client.request(UPLOAD) {
                    drive(token, HttpMethod.Post)
                    parameter("uploadType", "resumable")
                    header("X-Upload-Content-Type", item.mimeType)
                    header("X-Upload-Content-Length", bytes.size.toString())
                    json(metadata)
                }
            check(session)
            val location =
                session.headers[HttpHeaders.Location]
                    ?: throw Failed(SendResult.Retryable("Google Driveの応答にアップロードの場所がない"))
            check(
                client.request(location) {
                    drive(token, HttpMethod.Put)
                    setBody(ByteArrayContent(bytes, ContentType.parse(item.mimeType)))
                },
            )
        }
    }

    private fun HttpRequestBuilder.drive(
        token: String,
        method: HttpMethod,
    ) {
        this.method = method
        header(HttpHeaders.Authorization, "Bearer $token")
    }

    private fun HttpRequestBuilder.json(body: JsonObject) {
        setBody(ByteArrayContent(body.toString().encodeToByteArray(), ContentType.Application.Json))
    }

    private suspend fun check(response: HttpResponse): String {
        val code = response.status.value
        val body = response.bodyAsText()
        if (code in 200..299) return body
        val result =
            when (code) {
                401 -> SendResult.Retryable("HTTP 401（アクセストークンを取り直して送り直す）")
                // Drive reports its request limits as 403; anything else under 403 (no storage left, no access) stays.
                403 ->
                    if (RATE_LIMIT_REASONS.any { it in body }) {
                        SendResult.Retryable("HTTP 403（回数の上限）")
                    } else {
                        SendResult.Permanent("HTTP 403（Driveの容量か権限を確かめる）")
                    }
                404 -> SendResult.Retryable("HTTP 404（フォルダーを探し直して送り直す）")
                else -> classifyHttpStatus(code)
            }
        throw Failed(result, code)
    }

    private fun id(responseBody: String): String =
        runCatching { (Json.parseToJsonElement(responseBody) as JsonObject)["id"] as JsonPrimitive }
            .getOrNull()
            ?.content
            ?: throw Failed(SendResult.Retryable("Google Driveの応答にidがない"))

    /** Escapes a value for a string literal of the Drive search query. */
    private fun escape(value: String): String = value.replace("\\", "\\\\").replace("'", "\\'")

    companion object {
        /** The only scope the app asks for: files and folders this app created. */
        const val SCOPE = "https://www.googleapis.com/auth/drive.file"
        const val MAX_ATTACHMENT_BYTES = 25L * 1024 * 1024
        private const val MULTIPART_LIMIT_BYTES = 5 * 1024 * 1024
        private const val FILES = "https://www.googleapis.com/drive/v3/files"
        private const val UPLOAD = "https://www.googleapis.com/upload/drive/v3/files"
        private const val FOLDER_MIME = "application/vnd.google-apps.folder"
        private const val DELIVERY_KEY = "quikDelivery"
        private const val ITEM_KEY = "quikItem"
        private const val BODY_ITEM = "body"
        private const val MAX_NAME_LENGTH = 50
        private val RATE_LIMIT_REASONS = listOf("rateLimitExceeded", "userRateLimitExceeded")
    }
}
