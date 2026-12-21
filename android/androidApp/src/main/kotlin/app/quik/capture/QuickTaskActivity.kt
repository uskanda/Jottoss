package app.quik.capture

import android.content.Context
import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import app.quik.shared.model.EntryPoint
import app.quik.ui.Button
import app.quik.ui.QuikTheme
import app.quik.ui.Tokens

/** One line that becomes a ToDo, opened from the widget and the second tile (docs/android.md, "記録の入口"). */
class QuickTaskActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val entry = intent.getStringExtra(EXTRA_ENTRY)?.let(EntryPoint::valueOf) ?: EntryPoint.WIDGET
        setContent {
            QuikTheme {
                // The screen closes once the text is safe, as a task or as a memo; a message then says which.
                QuickTask(onSave = { text -> saveAsTask(this, text, entry, emptyList()) { finish() } }, onCancel = { finish() })
            }
        }
    }

    companion object {
        private const val EXTRA_ENTRY = "entry"

        fun intent(
            context: Context,
            entry: EntryPoint,
        ): Intent =
            Intent(context, QuickTaskActivity::class.java)
                .putExtra(EXTRA_ENTRY, entry.name)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
    }
}

@Composable
private fun QuickTask(
    onSave: (String) -> Unit,
    onCancel: () -> Unit,
) {
    var text by rememberSaveable { mutableStateOf("") }
    var saving by remember { mutableStateOf(false) }
    val focus = remember { FocusRequester() }
    val keyboard = LocalSoftwareKeyboardController.current
    val submit: () -> Unit = {
        if (text.isNotBlank() && !saving) {
            saving = true
            onSave(text)
        }
    }
    LaunchedEffect(Unit) {
        focus.requestFocus()
        keyboard?.show()
    }
    SheetSurface {
        Column(
            modifier = Modifier.fillMaxWidth().padding(Tokens.spacingMd),
            verticalArrangement = Arrangement.spacedBy(Tokens.spacingSm),
        ) {
            Text("ToDoを入れる", style = MaterialTheme.typography.labelLarge, modifier = Modifier.semantics { heading() })
            OutlinedTextField(
                value = text,
                onValueChange = { text = it },
                modifier = Modifier.fillMaxWidth().focusRequester(focus).semantics { contentDescription = "ToDoを1行で入れる" },
                readOnly = saving,
                placeholder = { Text("思いついたことを1行で") },
                textStyle = MaterialTheme.typography.bodyLarge,
                singleLine = true,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { submit() }),
            )
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(Tokens.spacingSm, Alignment.End),
            ) {
                TextButton(onClick = onCancel, modifier = Modifier.heightIn(min = Tokens.minTouch)) { Text("閉じる") }
                Button(onClick = submit, enabled = text.isNotBlank() && !saving) { Text(if (saving) "入れています…" else "入れる") }
            }
        }
    }
}
