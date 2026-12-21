package app.quik.shared.localmedia

import app.quik.shared.delivery.Connector
import app.quik.shared.delivery.SendResult
import app.quik.shared.model.Attachment
import app.quik.shared.model.Delivery
import app.quik.shared.model.DestinationConfig
import app.quik.shared.model.Memo
import app.quik.shared.model.Secrets
import app.quik.shared.webhook.FileReader
import kotlinx.coroutines.CancellationException

enum class MediaKind {
    IMAGE,
    VIDEO,
}

/** The device's shared photo and video storage. The platform implements it (MediaStore on Android). */
interface MediaLibrary {
    /** False when this device cannot save without a storage permission the app does not ask for. */
    val supported: Boolean

    /** Writes one file into [folder] under the place the device keeps [kind]; throws when it cannot. */
    suspend fun save(
        kind: MediaKind,
        folder: String,
        fileName: String,
        mimeType: String,
        bytes: ByteArray,
    )
}

sealed interface LocalMediaError {
    data object BlankName : LocalMediaError

    data object BlankFolderName : LocalMediaError

    /** The folder name would name a path or a hidden folder. */
    data object InvalidFolderName : LocalMediaError
}

/** Errors that keep a save-to-device destination from being saved (local-media-destination spec). */
fun validateLocalMedia(
    name: String,
    folderName: String,
): List<LocalMediaError> =
    buildList {
        if (name.isBlank()) add(LocalMediaError.BlankName)
        val folder = folderName.trim()
        when {
            folder.isEmpty() -> add(LocalMediaError.BlankFolderName)
            folder.startsWith(".") || folder.any { it in "/\\:" } -> add(LocalMediaError.InvalidFolderName)
        }
    }

/**
 * Saves a memo's images and videos to the device (local-media-destination spec). The body and other files are not
 * written. A retry after the app died right after a write saves that file once more; that rare duplicate is accepted.
 */
class LocalMediaConnector(
    private val files: FileReader,
    private val library: MediaLibrary,
) : Connector {
    override suspend fun send(
        delivery: Delivery,
        memo: Memo,
        attachments: List<Attachment>,
        config: DestinationConfig,
        secrets: Secrets,
    ): SendResult {
        require(config is DestinationConfig.LocalMedia)
        if (!library.supported) return SendResult.Permanent("この端末では保存できない（Android 10以上が要る）")
        val media = attachments.mapNotNull { attachment -> kindOf(attachment)?.let { it to attachment } }
        // Succeeding here would archive a memo that left nothing behind.
        if (media.isEmpty()) return SendResult.Permanent("保存できる画像と動画のどちらもない")
        return try {
            media.forEach { (kind, attachment) ->
                library.save(kind, config.folderName, attachment.fileName, attachment.mimeType, files.read(attachment.path))
            }
            SendResult.Success
        } catch (e: Exception) {
            if (e is CancellationException) throw e
            SendResult.Retryable("端末に保存できない: ${e.message ?: e::class.simpleName}")
        }
    }

    private fun kindOf(attachment: Attachment): MediaKind? =
        when {
            attachment.mimeType.startsWith("image/") -> MediaKind.IMAGE
            attachment.mimeType.startsWith("video/") -> MediaKind.VIDEO
            else -> null
        }
}
