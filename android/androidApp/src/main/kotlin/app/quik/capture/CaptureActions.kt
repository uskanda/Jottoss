package app.quik.capture

import android.content.Context
import android.net.Uri
import android.widget.Toast
import app.quik.container
import app.quik.shared.capture.UnsupportedContentException
import app.quik.shared.inbox.StoredFile
import app.quik.shared.model.EntryPoint
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Copies the given files, skipping content the app does not take. */
suspend fun copyAttachments(
    context: Context,
    uris: List<Uri>,
): CopyResult =
    withContext(Dispatchers.IO) {
        val store = context.container.attachments
        val files = mutableListOf<StoredFile>()
        var skipped = 0
        uris.forEach { uri ->
            try {
                files += store.copy(uri)
            } catch (e: UnsupportedContentException) {
                skipped++
            }
        }
        CopyResult(files, skipped)
    }

data class CopyResult(
    val files: List<StoredFile>,
    val skipped: Int,
)

/** Saves a finished capture and runs the rules on it, outliving the calling screen. */
fun saveAndEvaluate(
    context: Context,
    body: String,
    entryPoint: EntryPoint,
    uris: List<Uri>,
) {
    val app = context.applicationContext
    app.container.scope.launch {
        val copied = copyAttachments(app, uris)
        if (body.isBlank() && copied.files.isEmpty()) return@launch
        val inbox = app.container.inbox
        val id = inbox.capture(body.trim(), entryPoint, sourceApp = null, files = copied.files)
        inbox.evaluate(id)
        withContext(Dispatchers.Main) { Toast.makeText(app, "保存しました", Toast.LENGTH_SHORT).show() }
    }
}
