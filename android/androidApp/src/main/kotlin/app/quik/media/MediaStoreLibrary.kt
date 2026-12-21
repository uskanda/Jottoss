package app.quik.media

import android.content.ContentValues
import android.content.Context
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import app.quik.shared.localmedia.MediaKind
import app.quik.shared.localmedia.MediaLibrary
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.IOException

/**
 * Saves images under Pictures and videos under Movies through MediaStore (local-media-destination spec). From
 * Android 10 an app may add its own files there without a storage permission; on older versions nothing is saved.
 */
class MediaStoreLibrary(
    context: Context,
) : MediaLibrary {
    private val resolver = context.applicationContext.contentResolver

    override val supported: Boolean get() = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q

    override suspend fun save(
        kind: MediaKind,
        folder: String,
        fileName: String,
        mimeType: String,
        bytes: ByteArray,
    ) = withContext(Dispatchers.IO) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) throw IOException("Android 10以上が要る")
        val volume = MediaStore.VOLUME_EXTERNAL_PRIMARY
        val (collection, directory) =
            when (kind) {
                MediaKind.IMAGE -> MediaStore.Images.Media.getContentUri(volume) to Environment.DIRECTORY_PICTURES
                MediaKind.VIDEO -> MediaStore.Video.Media.getContentUri(volume) to Environment.DIRECTORY_MOVIES
            }
        val values =
            ContentValues().apply {
                put(MediaStore.MediaColumns.DISPLAY_NAME, fileName)
                put(MediaStore.MediaColumns.MIME_TYPE, mimeType)
                put(MediaStore.MediaColumns.RELATIVE_PATH, "$directory/$folder")
                // Hidden from other apps until the bytes are all there.
                put(MediaStore.MediaColumns.IS_PENDING, 1)
            }
        val uri = resolver.insert(collection, values) ?: throw IOException("保存先を作れない")
        try {
            val output = resolver.openOutputStream(uri) ?: throw IOException("保存先を開けない")
            output.use { it.write(bytes) }
            resolver.update(uri, ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }, null, null)
        } catch (e: Exception) {
            resolver.delete(uri, null, null)
            throw e
        }
        Unit
    }
}
