package app.quik.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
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
import app.quik.shared.xpost.XSettings
import app.quik.shared.xpost.XSource

/** The X part of the settings screen (app-settings spec, "Xの設定" and the requirements after it). */
@Composable
fun XSettingsSection() {
    val context = LocalContext.current
    val container = context.container
    val status = remember { AppSettings(context) }
    var saved by remember { mutableStateOf(container.xSettings.load()) }
    var enabled by remember { mutableStateOf(saved.enabled) }
    var source by remember { mutableStateOf(saved.source) }
    var token by remember { mutableStateOf(saved.bearerToken) }
    var message by remember { mutableStateOf<String?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var confirmingClear by remember { mutableStateOf(false) }
    val note = MaterialTheme.typography.labelSmall
    val noteColor = MaterialTheme.colorScheme.onSurfaceVariant

    Text("Xのポストの取り込み", style = MaterialTheme.typography.labelLarge)
    Text(
        "メモの本文にXのポストのURLがあるとき、ポストの画像と動画を添付に加え、リンク先のURLを本文に足します。" +
            "取り込んでからルールを評価するので、画像や動画をGoogle Driveや端末へ自動で保存できます。",
        style = note,
        color = noteColor,
    )
    Text(
        "動画は25MB以下のものを取り込みます。Xの設定はこの端末に暗号化して保存し、設定ファイルと同期には含めません。",
        style = note,
        color = noteColor,
    )
    Text(
        "取り込んだ画像と動画の扱いは、Xの規約に従ってください。Xで削除や非公開になった内容は、保存先からも消すよう求められています。",
        style = note,
        color = noteColor,
    )

    Row(verticalAlignment = Alignment.CenterVertically) {
        Text("Xのポストを取り込む", modifier = Modifier.weight(1f))
        Switch(checked = enabled, onCheckedChange = { enabled = it })
    }
    Text("取得の手段", style = MaterialTheme.typography.labelLarge)
    XSource.entries.forEach { option ->
        // The button sits by the label; the note runs on below it.
        Row(
            verticalAlignment = Alignment.Top,
            modifier =
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = Tokens.minTouch)
                    .selectable(selected = source == option, role = Role.RadioButton, onClick = { source = option }),
        ) {
            RadioButton(selected = source == option, onClick = null)
            Column {
                Text(sourceLabel(option))
                Text(sourceNote(option), style = note, color = noteColor)
            }
        }
    }
    if (source == XSource.X_API) {
        OutlinedTextField(
            token,
            { token = it },
            label = { Text("Bearer Token") },
            singleLine = true,
            visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
            modifier = Modifier.fillMaxWidth(),
        )
    }
    Row(horizontalArrangement = Arrangement.spacedBy(Tokens.spacingSm)) {
        OutlinedButton(onClick = {
            message = null
            if (enabled && source == XSource.X_API && token.isBlank()) {
                error = "公式のX APIで読むには、Bearer Tokenを入力してください。"
            } else if (enabled && source == XSource.SERVER && container.syncSettings.load() == null) {
                error = "Jottossのサーバーで読むには、先に同期を設定してください。"
            } else {
                val next = XSettings(enabled, token.trim(), source)
                container.xSettings.save(next)
                // What failed under the old settings says nothing about the new ones.
                status.xLastError = null
                saved = next
                token = next.bearerToken
                error = null
                message = if (next.usable) "Xの設定を保存しました。" else "Xの設定を保存しました。ポストは取り込みません。"
            }
        }) { Text("Xの設定を保存") }
        if (saved.bearerToken.isNotEmpty()) TextButton(onClick = { confirmingClear = true }) { Text("Bearer Tokenを削除") }
    }
    if (saved.usable && error == null) {
        status.xLastError?.let { Text("直近のポストを取り込めませんでした。$it", style = MaterialTheme.typography.bodyMedium, color = noteColor) }
    }
    error?.let { ErrorBanner(it) }
    message?.let { Text(it, style = MaterialTheme.typography.bodyMedium) }

    if (confirmingClear) {
        AlertDialog(
            onDismissRequest = { confirmingClear = false },
            title = { Text("Bearer Tokenを削除しますか") },
            text = { Text("この端末からBearer Tokenを削除します。ポストの取り込みは行われなくなります。メモと添付は残ります。") },
            confirmButton = {
                TextButton(onClick = {
                    confirmingClear = false
                    container.xSettings.clearToken()
                    status.xLastError = null
                    saved = container.xSettings.load()
                    token = ""
                    error = null
                    message = "Bearer Tokenを削除しました。"
                }) { Text("削除する") }
            },
            dismissButton = { TextButton(onClick = { confirmingClear = false }) { Text("やめる") } },
        )
    }
}

private fun sourceLabel(source: XSource): String =
    when (source) {
        XSource.SERVER -> "Jottossのサーバー"
        XSource.X_API -> "公式のX API"
    }

private fun sourceNote(source: XSource): String =
    when (source) {
        XSource.SERVER ->
            "同期のサーバーがFxTwitterで読み、読めないポストだけをサーバーに登録した読み取り用のアカウントで読みます。" +
                "利用料はかかりません。同期の設定が要ります。"
        XSource.X_API ->
            "Xの開発者コンソールで作ったBearer Tokenと、購入したクレジットが要ります。ポストを1件読むたびに、X APIの利用料がかかります。"
    }
