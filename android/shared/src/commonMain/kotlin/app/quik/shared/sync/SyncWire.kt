package app.quik.shared.sync

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** The memo as the sync server exchanges it (add-web-sync design.md, decision 3). */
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

internal val SyncJson =
    Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

/** A short stable digest of what the device would send for a memo; a different digest means the memo changed. */
internal fun MemoDto.digest(): String {
    // 64-bit FNV-1a over the UTF-8 bytes of the JSON form.
    var hash = -0x340d631b7bdddcdbL
    SyncJson.encodeToString(MemoDto.serializer(), this).encodeToByteArray().forEach { byte ->
        hash = (hash xor (byte.toLong() and 0xff)) * 0x100000001b3L
    }
    return hash.toULong().toString(16)
}
