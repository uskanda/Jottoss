package app.quik.capture

import android.content.Context
import android.net.Uri
import android.widget.Toast
import app.quik.container
import app.quik.shared.capture.UnsupportedContentException
import app.quik.shared.inbox.StoredFile
import app.quik.shared.model.EntryPoint
import app.quik.shared.task.splitTaskText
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

/** Saves a memo and sends it to the server, outliving the calling screen. Offline, it waits on the device. */
fun saveMemo(
    context: Context,
    body: String,
    entryPoint: EntryPoint,
    uris: List<Uri>,
) {
    val app = context.applicationContext
    app.container.scope.launch {
        val copied = copyAttachments(app, uris)
        if (body.isBlank() && copied.files.isEmpty()) return@launch
        app.container.memos.capture(body.trim(), entryPoint, sourceApp = null, files = copied.files)
        withContext(Dispatchers.Main) { Toast.makeText(app, "保存しました", Toast.LENGTH_SHORT).show() }
    }
}

/**
 * Saves [text] as a task: the first line is the title, the rest its memo. With images, the memo comes first, because
 * a task holds no files: the task then points to it, and the memo is archived. [onSaved] runs on the main thread.
 */
fun saveAsTask(
    context: Context,
    text: String,
    entryPoint: EntryPoint,
    uris: List<Uri>,
    onSaved: () -> Unit,
) {
    val app = context.applicationContext
    app.container.scope.launch {
        val files = copyAttachments(app, uris).files
        val (title, memo) = splitTaskText(text) ?: return@launch
        if (files.isEmpty()) {
            app.container.today.add(title, memo)
        } else {
            val id = app.container.memos.capture(text.trim(), entryPoint, sourceApp = null, files = files, sendNow = false)
            app.container.memos.toTask(id)
        }
        withContext(Dispatchers.Main) {
            Toast.makeText(app, "ToDoに入れました", Toast.LENGTH_SHORT).show()
            onSaved()
        }
    }
}
