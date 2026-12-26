package app.quik.capture

import android.app.Application
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.viewModels
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.core.content.IntentCompat
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import app.quik.container
import app.quik.shared.model.EntryPoint
import app.quik.ui.Button
import app.quik.ui.QuikTheme
import app.quik.ui.Tokens
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** What arrived through the share screen. */
data class SharedContent(
    val text: String,
    val uris: List<Uri>,
)

fun Intent.sharedContent(): SharedContent? {
    val text =
        listOfNotNull(getStringExtra(Intent.EXTRA_SUBJECT), getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString())
            .distinct()
            .filter { it.isNotBlank() }
            .joinToString("\n")
    val uris =
        when (action) {
            Intent.ACTION_SEND -> listOfNotNull(IntentCompat.getParcelableExtra(this, Intent.EXTRA_STREAM, Uri::class.java))
            Intent.ACTION_SEND_MULTIPLE ->
                IntentCompat.getParcelableArrayListExtra(this, Intent.EXTRA_STREAM, Uri::class.java).orEmpty()
            else -> return null
        }
    return SharedContent(text, uris)
}

sealed interface ShareState {
    data object Saving : ShareState

    data class Saved(
        val memoId: String,
        val text: String,
        val attachmentCount: Int,
    ) : ShareState

    data object Rejected : ShareState
}

class ShareViewModel(
    app: Application,
) : AndroidViewModel(app) {
    val state = MutableStateFlow<ShareState>(ShareState.Saving)

    /** Text the user is adding; kept here so it survives a configuration change. */
    var addition = ""
    private var started = false
    private var finished = false

    /** Saves the shared content at once, before the user adds anything (docs/android.md, "記録の入口"). */
    fun start(
        content: SharedContent,
        sourceApp: String?,
    ) {
        if (started) return
        started = true
        viewModelScope.launch {
            val ctx = getApplication<Application>()
            val copied = copyAttachments(ctx, content.uris)
            if (content.text.isBlank() && copied.files.isEmpty()) {
                state.value = ShareState.Rejected
                return@launch
            }
            // Saved here at once, so nothing is lost if the screen goes away; sent to the server when it closes.
            val id = ctx.container.memos.capture(content.text, EntryPoint.SHARE, sourceApp, copied.files, sendNow = false)
            state.value = ShareState.Saved(id, content.text, copied.files.size)
        }
    }

    /** Closing the append screen completes the capture: append the text, send the memo, and tell how that went. */
    fun finish() {
        val saved = state.value as? ShareState.Saved ?: return
        if (finished) return
        finished = true
        val ctx = getApplication<Application>()
        ctx.container.scope.launch {
            ctx.container.memos.finishCapture(saved.memoId, addition)
            val standing = ctx.container.sendAndWait(listOf(saved.memoId))
            withContext(Dispatchers.Main) { tell(ctx, standing.message("メモ"), standing) }
        }
    }
}

class ShareActivity : ComponentActivity() {
    private val model: ShareViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val content = intent.sharedContent()
        if (content == null) {
            finish()
            return
        }
        val source = referrer?.takeIf { it.scheme == "android-app" }?.host?.takeIf { it != packageName }
        model.start(content, source)
        setContent {
            QuikTheme {
                val state by model.state.collectAsState()
                when (val s = state) {
                    ShareState.Saving -> Unit
                    ShareState.Rejected -> {
                        Toast.makeText(this, "対応していない種類のため保存しませんでした", Toast.LENGTH_LONG).show()
                        finish()
                    }
                    is ShareState.Saved ->
                        AppendSheet(
                            saved = s,
                            onAdditionChange = { model.addition = it },
                            onDone = { finish() },
                        )
                }
            }
        }
    }

    override fun onStop() {
        super.onStop()
        // Leaving the screen in any way (done, back, home) closes the capture.
        if (model.state.value is ShareState.Saved) {
            model.finish()
            if (!isFinishing) finish()
        }
    }
}

@Composable
private fun AppendSheet(
    saved: ShareState.Saved,
    onAdditionChange: (String) -> Unit,
    onDone: () -> Unit,
) {
    var text by androidx.compose.runtime.saveable
        .rememberSaveable { androidx.compose.runtime.mutableStateOf("") }
    SheetSurface {
        Column(
            modifier = Modifier.fillMaxWidth().padding(Tokens.spacingMd).imePadding(),
            verticalArrangement = Arrangement.spacedBy(Tokens.spacingSm),
        ) {
            Text("保存しました", style = MaterialTheme.typography.headlineSmall)
            val summary =
                buildList {
                    if (saved.text.isNotBlank()) {
                        add(
                            saved.text
                                .lines()
                                .first()
                                .take(60),
                        )
                    }
                    if (saved.attachmentCount > 0) add("添付 ${saved.attachmentCount}件")
                }.joinToString(" / ")
            Text(summary, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            OutlinedTextField(
                value = text,
                onValueChange = {
                    text = it
                    onAdditionChange(it)
                },
                modifier = Modifier.fillMaxWidth().heightIn(min = Tokens.minTouch),
                placeholder = { Text("メモを追記（任意）") },
                textStyle = MaterialTheme.typography.bodyLarge,
            )
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.End,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Button(onClick = onDone, modifier = Modifier.heightIn(min = Tokens.minTouch)) { Text("完了") }
            }
        }
    }
}
