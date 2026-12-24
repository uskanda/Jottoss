package app.quik.shared.sync

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** The memo as the server answers it (`MemoDto` in `src/memo-contract.ts`). Keep the two in step. */
@Serializable
data class MemoDto(
    val id: String,
    val body: String,
    val createdAt: Long,
    val updatedAt: Long,
    val entryPoint: String,
    val sourceApp: String? = null,
    val evaluated: Boolean,
    val archivedAt: Long? = null,
    val deletedAt: Long? = null,
    val attachments: List<AttachmentDto> = emptyList(),
    val deliveries: List<DeliveryDto> = emptyList(),
    /** Tag names. The server ignores what the device sends here. */
    val tags: List<String> = emptyList(),
)

@Serializable
data class AttachmentDto(
    val id: String,
    val mimeType: String,
    val fileName: String,
    val sizeBytes: Long,
    /** False when the file exists only on the device, for example because it is over the size limit. */
    val stored: Boolean = false,
)

@Serializable
data class DeliveryDto(
    val id: String,
    val destinationName: String,
    val status: String,
    val lastError: String? = null,
    val sentAt: Long? = null,
)

@Serializable
data class SyncRequest(
    val cursor: Long,
    val changes: List<MemoDto>,
)

@Serializable
data class SyncResponse(
    val cursor: Long,
    val changes: List<MemoDto>,
)

val SyncJson =
    Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }
