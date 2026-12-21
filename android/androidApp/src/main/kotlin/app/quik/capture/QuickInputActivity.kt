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
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import app.quik.shared.model.EntryPoint
import app.quik.ui.Button
import app.quik.ui.QuikTheme
import app.quik.ui.Tokens

/** The small input screen opened from the widget and the tile (capture spec, "簡易入力画面"). */
class QuickInputActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val entry = intent.getStringExtra(EXTRA_ENTRY)?.let(EntryPoint::valueOf) ?: EntryPoint.WIDGET
        setContent {
            QuikTheme {
                QuickInput(
                    onSave = { text ->
                        saveAndEvaluate(this, text, entry, emptyList())
                        finish()
                    },
                    onCancel = { finish() },
                )
            }
        }
    }

    companion object {
        const val EXTRA_ENTRY = "entry"

        fun intent(
            context: Context,
            entry: EntryPoint,
        ): Intent =
            Intent(context, QuickInputActivity::class.java)
                .putExtra(EXTRA_ENTRY, entry.name)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
    }
}

@Composable
private fun QuickInput(
    onSave: (String) -> Unit,
    onCancel: () -> Unit,
) {
    var text by rememberSaveable { mutableStateOf("") }
    val focus = remember { FocusRequester() }
    val keyboard = LocalSoftwareKeyboardController.current
    LaunchedEffect(Unit) {
        focus.requestFocus()
        keyboard?.show()
    }
    SheetSurface {
        Column(
            modifier = Modifier.fillMaxWidth().padding(Tokens.spacingMd),
            verticalArrangement = Arrangement.spacedBy(Tokens.spacingSm),
        ) {
            OutlinedTextField(
                value = text,
                onValueChange = { text = it },
                modifier = Modifier.fillMaxWidth().heightIn(min = Tokens.minTouch).focusRequester(focus),
                placeholder = { Text("何を残す？") },
                textStyle = MaterialTheme.typography.bodyLarge,
                minLines = 2,
            )
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(Tokens.spacingSm, androidx.compose.ui.Alignment.End),
            ) {
                TextButton(onClick = onCancel, modifier = Modifier.heightIn(min = Tokens.minTouch)) { Text("閉じる") }
                Button(
                    onClick = { onSave(text) },
                    enabled = text.isNotBlank(),
                    modifier = Modifier.heightIn(min = Tokens.minTouch),
                ) { Text("保存") }
            }
        }
    }
}
