package app.quik.ui

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import app.quik.AppSettings
import app.quik.container
import app.quik.shared.settings.RetentionDays
import app.quik.shared.settings.SettingsFile
import app.quik.shared.settings.SettingsTransfer
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
fun SettingsScreen(
    nav: Navigator,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    val container = context.container
    val scope = rememberCoroutineScope()
    val settings = remember { AppSettings(context) }
    val transfer = remember { SettingsTransfer(container.db) }
    var message by remember { mutableStateOf<String?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var pendingImport by remember { mutableStateOf<SettingsFile.Content?>(null) }
    var retention by remember { mutableStateOf(settings.retentionDays.toString()) }

    val exportLauncher =
        rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { uri ->
            if (uri == null) return@rememberLauncherForActivityResult
            scope.launch {
                val text = transfer.export()
                withContext(Dispatchers.IO) {
                    context.contentResolver.openOutputStream(uri)?.use { it.write(text.encodeToByteArray()) }
                }
                error = null
                message = "設定ファイルを書き出しました。認証情報は含まれません。"
            }
        }
    val importLauncher =
        rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
            if (uri == null) return@rememberLauncherForActivityResult
            scope.launch {
                val text =
                    withContext(Dispatchers.IO) {
                        runCatching { context.contentResolver.openInputStream(uri)?.use { it.readBytes().decodeToString() } }.getOrNull()
                    }
                message = null
                when (val parsed = text?.let(SettingsFile::parse) ?: SettingsFile.Parsed.Invalid("読み込めない")) {
                    is SettingsFile.Parsed.Ok -> pendingImport = parsed.content
                    is SettingsFile.Parsed.UnsupportedVersion ->
                        error = "この設定ファイル（形式の版 ${parsed.version}）は新しすぎます。アプリを更新してください。"
                    is SettingsFile.Parsed.Invalid -> error = "設定ファイルを読み込めませんでした（${parsed.reason}）。"
                }
            }
        }

    SubScreen("設定", nav::back, modifier) {
        Column(modifier = Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(Tokens.spacingSm)) {
            Text("設定ファイル", style = MaterialTheme.typography.labelLarge)
            Text(
                "ルールと転送先をJSONで書き出し、別の端末で読み込めます。認証情報は含めません。",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Row(horizontalArrangement = Arrangement.spacedBy(Tokens.spacingSm)) {
                OutlinedButton(onClick = { exportLauncher.launch("jottoss-settings.json") }) { Text("書き出す") }
                OutlinedButton(onClick = { importLauncher.launch(arrayOf("application/json", "text/plain", "*/*")) }) { Text("読み込む") }
            }

            Text("保持期間", style = MaterialTheme.typography.labelLarge)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Tokens.spacingSm)) {
                OutlinedTextField(
                    retention,
                    { retention = it },
                    label = { Text("日数（1〜365）") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    modifier = Modifier.weight(1f),
                )
                Button(onClick = {
                    val days = RetentionDays.parse(retention)
                    if (days == null) {
                        message = null
                        error = "保持期間は1から365の日数で入力してください。"
                    } else {
                        settings.retentionDays = days
                        error = null
                        message = "保持期間を${days}日にしました。"
                    }
                }) { Text("保存") }
            }
            Text(
                "アーカイブしたメモは、この日数が過ぎると端末から外します。同期していれば、サーバーには残ります。同期していないと、メモは消えます。",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )

            error?.let { ErrorBanner(it) }
            message?.let { Text(it, style = MaterialTheme.typography.bodyMedium) }

            LlmSettingsSection()
        }
    }

    pendingImport?.let { content ->
        AlertDialog(
            onDismissRequest = { pendingImport = null },
            title = { Text("設定を置き換えますか") },
            text = {
                Text(
                    "今のルールと転送先を、設定ファイルの内容（ルール${content.rules.size}件、転送先${content.destinations.size}件）で置き換えます。" +
                        "認証情報は入力し直す必要があります。",
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    pendingImport = null
                    scope.launch {
                        transfer.replaceWith(content)
                        error = null
                        message = "設定を読み込みました。"
                    }
                }) { Text("置き換える") }
            },
            dismissButton = { TextButton(onClick = { pendingImport = null }) { Text("やめる") } },
        )
    }
}

/** Where the server is and how the app gets in (docs/android.md, "同期"). */
@Composable
fun SyncSettingsScreen(nav: Navigator) = SettingsSection("同期", nav) { SyncSettingsSection() }

@Composable
fun XSettingsScreen(nav: Navigator) = SettingsSection("Xの取り込み", nav) { XSettingsSection() }

@Composable
private fun SettingsSection(
    title: String,
    nav: Navigator,
    content: @Composable () -> Unit,
) = SubScreen(title, nav::back) {
    Column(modifier = Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(Tokens.spacingSm)) {
        content()
    }
}
