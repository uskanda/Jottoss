package app.quik.capture

import android.Manifest
import android.content.ContentUris
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import android.util.Size
import androidx.core.content.ContextCompat

/** How much of the photo library the app may read. */
enum class PhotoAccess { FULL, PARTIAL, NONE }

/** Reads the newest images from the device's photo library (capture spec, "直近の画像"). */
object RecentImages {
    /** The permissions to request on this API level. */
    val permissions: Array<String> =
        when {
            Build.VERSION.SDK_INT >= 34 ->
                arrayOf(Manifest.permission.READ_MEDIA_IMAGES, Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED)
            Build.VERSION.SDK_INT >= 33 -> arrayOf(Manifest.permission.READ_MEDIA_IMAGES)
            else -> arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE)
        }

    fun access(context: Context): PhotoAccess {
        fun granted(p: String) = ContextCompat.checkSelfPermission(context, p) == PackageManager.PERMISSION_GRANTED
        return when {
            Build.VERSION.SDK_INT >= 33 && granted(Manifest.permission.READ_MEDIA_IMAGES) -> PhotoAccess.FULL
            Build.VERSION.SDK_INT >= 34 && granted(Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED) -> PhotoAccess.PARTIAL
            Build.VERSION.SDK_INT < 33 && granted(Manifest.permission.READ_EXTERNAL_STORAGE) -> PhotoAccess.FULL
            else -> PhotoAccess.NONE
        }
    }

    /** The newest images first; empty without permission. With partial access, only the images the user allowed. */
    fun query(
        context: Context,
        limit: Int,
    ): List<Uri> {
        if (access(context) == PhotoAccess.NONE) return emptyList()
        val collection = MediaStore.Images.Media.EXTERNAL_CONTENT_URI
        val projection = arrayOf(MediaStore.Images.Media._ID)
        val order = "${MediaStore.Images.Media.DATE_ADDED} DESC"
        val uris = mutableListOf<Uri>()
        context.contentResolver.query(collection, projection, null, null, order)?.use { cursor ->
            val id = cursor.getColumnIndexOrThrow(MediaStore.Images.Media._ID)
            while (cursor.moveToNext() && uris.size < limit) {
                uris += ContentUris.withAppendedId(collection, cursor.getLong(id))
            }
        }
        return uris
    }

    /** A small bitmap for the widget, or null when the image cannot be read. */
    @Suppress("DEPRECATION")
    fun thumbnail(
        context: Context,
        uri: Uri,
        sizePx: Int,
    ): Bitmap? =
        runCatching {
            if (Build.VERSION.SDK_INT >= 29) {
                context.contentResolver.loadThumbnail(uri, Size(sizePx, sizePx), null)
            } else {
                MediaStore.Images.Thumbnails.getThumbnail(
                    context.contentResolver,
                    ContentUris.parseId(uri),
                    MediaStore.Images.Thumbnails.MICRO_KIND,
                    null,
                )
            }
        }.getOrNull()
}
