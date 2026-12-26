package app.quik

import android.content.Context
import app.quik.shared.db.AttachmentEntity
import app.quik.shared.sync.ApiException
import app.quik.shared.sync.JottossApi
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.io.File

/**
 * The server keeps the files of attachments; the app fetches one when a screen shows it and keeps it in its cache
 * folder, which the system may clear (docs/android.md, "データの置き場所").
 */
class RemoteFiles(
    context: Context,
    private val api: () -> JottossApi?,
) {
    private val dir = File(context.cacheDir, FOLDER)
    private val lock = Mutex()

    /**
     * The file to show: the one kept on the device, or a copy fetched from the server. Null when neither is there, or
     * when only the server has it and it is larger than [fetchUpTo] bytes.
     */
    suspend fun fileFor(
        attachment: AttachmentEntity,
        fetchUpTo: Long = Long.MAX_VALUE,
    ): File? {
        attachment.path
            ?.let { File(it) }
            ?.takeIf { it.exists() }
            ?.let { return it }
        if (!attachment.remote) return null
        val cached = File(dir, attachment.id)
        if (cached.exists()) return cached
        if (attachment.sizeBytes > fetchUpTo) return null
        val server = api() ?: return null
        return lock.withLock {
            if (cached.exists()) return@withLock cached
            try {
                val data = server.download(attachment.id)
                withContext(Dispatchers.IO) {
                    dir.mkdirs()
                    val partial = File(dir, "${attachment.id}.part")
                    partial.writeBytes(data)
                    partial.renameTo(cached)
                }
                cached
            } catch (_: ApiException) {
                null
            }
        }
    }

    companion object {
        /** The folder in the cache that holds the files of attachments by their id. */
        const val FOLDER = "attachments"
    }
}
