package app.quik.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import app.quik.AppSettings
import app.quik.container
import app.quik.shared.llm.LlmModels
import app.quik.shared.llm.LlmSettings

private fun modelLabel(model: String) =
    when (model) {
        "claude-haiku-5-5" -> "Claude Haiku 5.5（速く、利用料が低い）"
        "claude-sonnet-5-5" -> "Claude Sonnet 5.5"
        "claude-opus-5-5" -> "Claude Opus 5.5"
        else -> model
    }

/** The LLM part of the settings screen (app-settings spec, "LLMの設定" and the requirements after it). */
@Composable
fun LlmSettingsSection() {
    val context = LocalContext.current
    val container = context.container
    val status = remember { AppSettings(context) }
    var saved by remember { mutableStateOf(container.llmSettings.load()) }
    var enabled by remember { mutableStateOf(saved.enabled) }
    var model by remember { mutableStateOf(saved.model) }
    var apiKey by remember { mutableStateOf(saved.apiKey) }
    var message by remember { mutableStateOf<String?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var confirmingClear by remember { mutableStateOf(false) }
    val note = MaterialTheme.typography.labelSmall
    val noteColor = MaterialTheme.colorScheme.onSurfaceVariant

    Text("LLMの判定", style = MaterialTheme.typography.labelLarge)
    Text(
        "自然文の条件を持つルールがあるとき、ほかのルールに当たらなかったメモについて、AnthropicのClaude APIに判定を求めます。",
        style = note,
        color = noteColor,
    )
    Text(
        "送る内容は、メモの本文、メモの種類（テキスト、URL、画像、PDF、動画）、ルールの自然文の条件です。" +
            "添付の画像、PDF、動画の中身、ファイル名、転送先の設定は送りません。",
        style = note,
        color = noteColor,
    )
    Text("LLMの判定で決まった転送先は確認待ちになり、承認するまで送りません。", style = note, color = noteColor)
    Text("判定のたびに、Claude APIの利用料がかかります。APIキーはこの端末に暗号化して保存し、設定ファイルと同期には含めません。", style = note, color = noteColor)

    Row(verticalAlignment = Alignment.CenterVertically) {
        Text("LLMの判定を使う", modifier = Modifier.weight(1f))
        Switch(checked = enabled, onCheckedChange = { enabled = it })
    }
    Text("モデル", style = MaterialTheme.typography.labelLarge)
    LlmModels.ALL.forEach { option ->
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier =
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = Tokens.minTouch)
                    .selectable(selected = model == option, role = Role.RadioButton, onClick = { model = option }),
        ) {
            RadioButton(selected = model == option, onClick = null)
            Text(modelLabel(option))
        }
    }
    OutlinedTextField(
        apiKey,
        { apiKey = it },
        label = { Text("APIキー") },
        singleLine = true,
        visualTransformation = PasswordVisualTransformation(),
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
        modifier = Modifier.fillMaxWidth(),
    )
    Row(horizontalArrangement = Arrangement.spacedBy(Tokens.spacingSm)) {
        OutlinedButton(onClick = {
            message = null
            if (enabled && apiKey.isBlank()) {
                error = "LLMの判定を使うには、APIキーを入力してください。"
            } else {
                val next = LlmSettings(enabled, model, apiKey.trim())
                container.llmSettings.save(next)
                // What failed under the old settings says nothing about the new ones.
                status.llmLastError = null
                saved = next
                apiKey = next.apiKey
                error = null
                message = if (next.usable) "LLMの設定を保存しました。" else "LLMの設定を保存しました。LLMの判定は使いません。"
            }
        }) { Text("LLMの設定を保存") }
        if (saved.apiKey.isNotEmpty()) TextButton(onClick = { confirmingClear = true }) { Text("APIキーを削除") }
    }
    if (saved.usable && error == null) {
        status.llmLastError?.let { Text("直近のLLMの判定を得られませんでした。$it", style = MaterialTheme.typography.bodyMedium, color = noteColor) }
    }
    error?.let { ErrorBanner(it) }
    message?.let { Text(it, style = MaterialTheme.typography.bodyMedium) }

    if (confirmingClear) {
        AlertDialog(
            onDismissRequest = { confirmingClear = false },
            title = { Text("APIキーを削除しますか") },
            text = { Text("この端末からAPIキーを削除します。LLMの判定は行われなくなります。ルールとメモは残ります。") },
            confirmButton = {
                TextButton(onClick = {
                    confirmingClear = false
                    container.llmSettings.clearApiKey()
                    status.llmLastError = null
                    saved = container.llmSettings.load()
                    apiKey = ""
                    error = null
                    message = "APIキーを削除しました。"
                }) { Text("削除する") }
            },
            dismissButton = { TextButton(onClick = { confirmingClear = false }) { Text("やめる") } },
        )
    }
}
