package app.quik.capture

import android.content.Context
import android.net.Uri
import android.widget.Toast
import app.quik.AppContainer
import app.quik.container
import app.quik.shared.capture.UnsupportedContentException
import app.quik.shared.data.Standing
import app.quik.shared.inbox.StoredFile
import app.quik.shared.model.EntryPoint
import app.quik.shared.task.splitTaskText
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.time.Duration.Companion.seconds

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

/** Saves a memo and sends it, outliving the calling screen, then says whether it reached the server. */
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
        val id = app.container.memos.capture(body.trim(), entryPoint, sourceApp = null, files = copied.files, sendNow = false)
        val standing = app.container.sendAndWait(listOf(id))
        withContext(Dispatchers.Main) { tell(app, standing.message("メモ"), standing) }
    }
}

/**
 * Saves [text] as a task: the first line is the title, the rest its memo. With images, the memo comes first, because
 * a task holds no files: the task then points to it, and the memo is archived. [onSaved] runs on the main thread once
 * the task is on the device; whether it reached the server is told after that.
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
        val split = splitTaskText(text)
        val (ids, what) =
            when {
                split != null && files.isEmpty() -> listOf(app.container.today.add(split.first, split.second)) to "ToDo"
                split != null -> {
                    val id = app.container.memos.capture(text.trim(), entryPoint, sourceApp = null, files = files, sendNow = false)
                    listOfNotNull(id, app.container.memos.toTask(id)) to "ToDo"
                }
                // Files without text give a task no title, so they are kept as a memo, to be made a task from the list.
                files.isNotEmpty() -> listOf(app.container.memos.capture("", entryPoint, null, files, sendNow = false)) to null
                else -> return@launch
            }
        withContext(Dispatchers.Main) { onSaved() }
        val standing = app.container.sendAndWait(ids)
        val message = what?.let { standing.message(it) } ?: ("題名が無いので、メモにしました。" + standing.message("メモ"))
        withContext(Dispatchers.Main) { tell(app, message, standing) }
    }
}

/** How long a save waits for the server before it says the change waits on the device; the send itself goes on. */
private val SEND_WAIT = 5.seconds

/**
 * Sends what waits in the outbox and says where the changes to [ids] stand, waiting at most [SEND_WAIT]. Null when the
 * send is still going on then, as with a large file: it may still reach the server.
 */
suspend fun AppContainer.sendAndWait(ids: List<String>): Standing? {
    val sending = scope.async { replicator.flush() }
    val finished = withTimeoutOrNull(SEND_WAIT) { sending.await() } != null
    val standing = replicator.standing(ids)
    return standing.takeIf { finished || it == Standing.SENT }
}

/** What a save tells the user about [what] (docs/android.md, "保存の後の知らせ"); null is a send still going on. */
fun Standing?.message(what: String): String =
    when (this) {
        null -> "${what}を送っています。通信できないときは、つながってから送ります"
        Standing.GONE -> "${what}はサーバーで削除されていたため、残りませんでした"
        Standing.SENT -> "${what}を送りました"
        Standing.WAITING -> "${what}を端末に残しました。つながったら送ります"
        Standing.REFUSED -> "${what}をサーバーが受け付けませんでした。「送れなかった変更」を見てください"
        Standing.NOT_CONFIGURED -> "${what}を端末に残しました。サーバーを設定すると送ります"
    }

/** Shows [message]; one that asks the user to wait or act stays longer. */
fun tell(
    context: Context,
    message: String,
    standing: Standing?,
) {
    Toast.makeText(context, message, if (standing == Standing.SENT) Toast.LENGTH_SHORT else Toast.LENGTH_LONG).show()
}
