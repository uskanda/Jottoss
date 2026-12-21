package app.quik.shared.todoist

import app.quik.shared.delivery.Connector
import app.quik.shared.delivery.SendResult
import app.quik.shared.delivery.classifyHttpStatus
import app.quik.shared.model.Attachment
import app.quik.shared.model.Delivery
import app.quik.shared.model.DestinationConfig
import app.quik.shared.model.Memo
import app.quik.shared.model.Secrets
import app.quik.shared.model.extractUrls
import app.quik.shared.model.label
import io.ktor.client.HttpClient
import io.ktor.client.request.header
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.content.ByteArrayContent
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlin.time.Instant

/**
 * Creates one Todoist task per memo with Todoist API v1 (todoist-destination spec).
 * Attachments are not uploaded; the description says they stay in Quik.
 * The endpoint has no idempotency key, so a retry after a lost response can create the task twice.
 */
class TodoistConnector(
    private val client: HttpClient,
) : Connector {
    override suspend fun send(
        delivery: Delivery,
        memo: Memo,
        attachments: List<Attachment>,
        config: DestinationConfig,
        secrets: Secrets,
    ): SendResult {
        require(config is DestinationConfig.Todoist)
        val token = secrets.values[TODOIST_API_TOKEN]
        if (token.isNullOrBlank()) return SendResult.Permanent("APIトークンが保存されていない")
        val body = task(memo, attachments, config).toString().encodeToByteArray()
        val code =
            try {
                client
                    .post(TASKS_URL) {
                        header(HttpHeaders.Authorization, "Bearer $token")
                        setBody(ByteArrayContent(body, ContentType.Application.Json))
                    }.status.value
            } catch (e: Exception) {
                if (e is CancellationException) throw e
                return SendResult.Retryable("通信に失敗: ${e.message ?: e::class.simpleName}")
            }
        return when (val result = classifyHttpStatus(code)) {
            is SendResult.Permanent -> SendResult.Permanent(result.reason + hint(code))
            else -> result
        }
    }

    private fun hint(code: Int): String =
        when (code) {
            401, 403 -> "（APIトークンが正しくないか、取り消されている）"
            400, 404 -> "（プロジェクトとセクションのIDが正しくない可能性がある）"
            else -> ""
        }

    /** The JSON body of the request (todoist-destination spec, "タスクの内容" and "タスクの説明"). */
    fun task(
        memo: Memo,
        attachments: List<Attachment>,
        config: DestinationConfig.Todoist,
    ): JsonObject {
        val content = content(memo, attachments)
        return buildJsonObject {
            put("content", content)
            put("description", description(memo, attachments, content))
            config.projectId?.takeIf { it.isNotBlank() }?.let { put("project_id", it) }
            config.sectionId?.takeIf { it.isNotBlank() }?.let { put("section_id", it) }
            if (config.labels.isNotEmpty()) putJsonArray("labels") { config.labels.forEach { add(it) } }
            put("priority", config.priority)
        }
    }

    private fun content(
        memo: Memo,
        attachments: List<Attachment>,
    ): String {
        val firstLine =
            memo.body
                .lineSequence()
                .map { it.trim() }
                .firstOrNull { it.isNotEmpty() }
        return when {
            firstLine != null -> cut(firstLine)
            attachments.isNotEmpty() -> cut(attachments.first().fileName)
            else -> NO_BODY
        }
    }

    /** Cuts at [MAX_CONTENT_LENGTH] without splitting a surrogate pair. */
    private fun cut(text: String): String {
        if (text.length <= MAX_CONTENT_LENGTH) return text
        val cut = text.take(MAX_CONTENT_LENGTH)
        return if (cut.last().isHighSurrogate()) cut.dropLast(1) else cut
    }

    private fun description(
        memo: Memo,
        attachments: List<Attachment>,
        content: String,
    ): String =
        buildList {
            val body = memo.body.trim()
            if (body.isNotEmpty() && body != content) {
                add(body)
                add("")
            }
            extractUrls(memo.body).forEach { add("URL: $it") }
            add("記録元: " + memo.entryPoint.label() + (memo.sourceApp?.let { "（$it）" } ?: ""))
            add("記録日時: " + Instant.fromEpochMilliseconds(memo.createdAtEpochMillis))
            if (attachments.isNotEmpty()) {
                add("添付: ${attachments.size}件（${attachments.joinToString("、") { it.fileName }}）はJottossにあります")
            }
        }.joinToString("\n")

    companion object {
        const val TASKS_URL = "https://api.todoist.com/api/v1/tasks"

        /** Todoist does not document a limit for a task's content; 500 is an assumption (add-connectors design.md). */
        const val MAX_CONTENT_LENGTH = 500
        private const val NO_BODY = "Jottossのメモ"
    }
}
