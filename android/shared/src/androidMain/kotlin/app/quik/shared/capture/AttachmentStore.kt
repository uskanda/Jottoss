package app.quik.shared.capture

import android.content.ContentResolver
import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import app.quik.shared.inbox.StoredFile
import java.io.File
import java.io.IOException
import java.util.UUID

/** Thrown for content the app does not take: anything other than images and PDFs (capture spec). */
class UnsupportedContentException(
    val mimeType: String?,
) : IOException("unsupported content type: $mimeType")

/** Copies shared or picked files into the app's own storage, so the memo survives the original's deletion. */
class AttachmentStore(
    private val context: Context,
) {
    private val dir: File get() = File(context.filesDir, "attachments").apply { mkdirs() }

    fun isSupported(mimeType: String?): Boolean = mimeType != null && (mimeType.startsWith("image/") || mimeType == PDF)

    fun mimeTypeOf(uri: Uri): String? =
        context.contentResolver.getType(uri)
            ?: extensionOf(uri)?.let { ext -> MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: FALLBACK[ext] }

    /** Copies [uri]; throws [UnsupportedContentException] for content other than images and PDFs. */
    fun copy(uri: Uri): StoredFile {
        val mimeType = mimeTypeOf(uri)
        if (!isSupported(mimeType)) throw UnsupportedContentException(mimeType)
        val name = displayName(uri) ?: "attachment"
        val target = File(dir, "${UUID.randomUUID()}-$name")
        val input = context.contentResolver.openInputStream(uri) ?: throw IOException("cannot open $uri")
        input.use { source -> target.outputStream().use { source.copyTo(it) } }
        return StoredFile(target.absolutePath, mimeType!!, name, target.length())
    }

    /** Saves a file received by sync and returns its path. */
    fun save(
        fileName: String,
        data: ByteArray,
    ): String {
        val target = File(dir, "${UUID.randomUUID()}-${fileName.sanitized()}")
        target.writeBytes(data)
        return target.absolutePath
    }

    /** Removes a copied file; used when a memo or attachment is deleted. */
    fun remove(path: String) {
        File(path).takeIf { it.path.startsWith(dir.path) }?.delete()
    }

    private fun displayName(uri: Uri): String? {
        if (uri.scheme == ContentResolver.SCHEME_CONTENT) {
            context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
                if (cursor.moveToFirst()) return cursor.getString(0)?.sanitized()
            }
        }
        return uri.lastPathSegment?.substringAfterLast('/')?.sanitized()
    }

    private fun extensionOf(uri: Uri): String? =
        (displayName(uri) ?: uri.lastPathSegment)
            ?.substringAfterLast('.', missingDelimiterValue = "")
            ?.lowercase()
            ?.ifEmpty { null }

    private fun String.sanitized(): String = replace(Regex("[^A-Za-z0-9._\\-\\p{L}]"), "_").take(80)

    private companion object {
        const val PDF = "application/pdf"
        val FALLBACK =
            mapOf(
                "png" to "image/png",
                "jpg" to "image/jpeg",
                "jpeg" to "image/jpeg",
                "gif" to "image/gif",
                "webp" to "image/webp",
                "heic" to "image/heic",
                "pdf" to PDF,
            )
    }
}
