package app.quik.ui

import android.content.pm.ApplicationInfo
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import app.quik.container
import app.quik.shared.sync.SyncOutcome
import app.quik.shared.sync.SyncSettings
import app.quik.shared.sync.SyncStatus
import app.quik.work.SyncWork
import kotlinx.coroutines.launch

/** The sync part of the settings screen (app-settings spec, "同期の設定" and the requirements after it). */
@Composable
fun SyncSettingsSection() {
    val context = LocalContext.current
    val container = context.container
    val scope = rememberCoroutineScope()
    // Debug builds may sync with a development server on this machine over http (add-web-sync design.md, decision 7).
    val allowLocalHttp = remember { context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0 }
    var saved by remember { mutableStateOf(container.syncSettings.load()) }
    var url by remember { mutableStateOf(saved?.serverUrl.orEmpty()) }
    var clientId by remember { mutableStateOf(saved?.clientId.orEmpty()) }
    var clientSecret by remember { mutableStateOf(saved?.clientSecret.orEmpty()) }
    var message by remember { mutableStateOf<String?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var confirmingClear by remember { mutableStateOf(false) }
    val status by container.sync.observeStatus().collectAsState(initial = SyncStatus(null, null))

    Text(
        "Jottossのサーバーを設定すると、メモを同期し、「今やる」と「探す」でToDoを使えます。設定しなければ、メモはこの端末だけに保存します。",
        style = MaterialTheme.typography.labelSmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
    Text(
        "同期する端末は1台にしてください。2台目を同期すると、同じメモが二重に送られるおそれがあります。",
        style = MaterialTheme.typography.labelSmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
    OutlinedTextField(
        url,
        { url = it },
        label = { Text("サーバーのURL") },
        placeholder = { Text("https://jottoss.example.com") },
        singleLine = true,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
        modifier = Modifier.fillMaxWidth(),
    )
    OutlinedTextField(
        clientId,
        { clientId = it },
        label = { Text("Client ID") },
        singleLine = true,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Ascii),
        modifier = Modifier.fillMaxWidth(),
    )
    OutlinedTextField(
        clientSecret,
        { clientSecret = it },
        label = { Text("Client Secret") },
        singleLine = true,
        visualTransformation = PasswordVisualTransformation(),
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
        modifier = Modifier.fillMaxWidth(),
    )
    Row(horizontalArrangement = Arrangement.spacedBy(Tokens.spacingSm)) {
        OutlinedButton(onClick = {
            val normalized = SyncSettings.normalizeUrl(url, allowLocalHttp)
            message = null
            when {
                normalized == null -> error = "サーバーのURLは、httpsで始まる形で入力してください（例: https://jottoss.example.com）。"
                clientId.isBlank() || clientSecret.isBlank() -> error = "Client IDとClient Secretを入力してください。"
                else ->
                    scope.launch {
                        val next = SyncSettings(normalized, clientId.trim(), clientSecret.trim())
                        // What was remembered belongs to the old server, or to one no longer known; a new one gets every memo again.
                        if (saved?.serverUrl != next.serverUrl) {
                            container.sync.reset()
                            container.today.forget()
                            container.search.forget()
                        }
                        container.syncSettings.save(next)
                        saved = next
                        url = normalized
                        SyncWork.schedulePeriodic(context)
                        SyncWork.requestNow(context)
                        error = null
                        message = "同期の設定を保存しました。"
                    }
            }
        }) { Text("同期を保存") }
        if (saved != null) {
            OutlinedButton(onClick = {
                scope.launch {
                    error = null
                    message = "同期しています。"
                    message =
                        when (val outcome = container.sync.run()) {
                            SyncOutcome.Success -> "同期しました。"
                            SyncOutcome.NotConfigured -> null
                            is SyncOutcome.Failed -> {
                                error = outcome.reason
                                null
                            }
                        }
                }
            }) { Text("今すぐ同期") }
        }
    }
    if (saved != null) {
        Text(
            status.lastSuccessAtMillis?.let { "最後に同期した日時: ${formatTime(it)}" } ?: "まだ同期していません。",
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        if (error == null) status.lastError?.let { ErrorBanner("直近の同期に失敗しました: $it") }
        TextButton(onClick = { confirmingClear = true }) { Text("同期を解除") }
    }
    error?.let { ErrorBanner(it) }
    message?.let { Text(it, style = MaterialTheme.typography.bodyMedium) }

    if (confirmingClear) {
        AlertDialog(
            onDismissRequest = { confirmingClear = false },
            title = { Text("同期を解除しますか") },
            text = { Text("この端末から同期の設定を削除します。端末のメモとサーバーのメモは、どちらも残ります。") },
            confirmButton = {
                TextButton(onClick = {
                    confirmingClear = false
                    scope.launch {
                        container.today.forget()
                        container.search.forget()
                        container.syncSettings.clear()
                        container.sync.reset()
                        SyncWork.schedulePeriodic(context)
                        saved = null
                        url = ""
                        clientId = ""
                        clientSecret = ""
                        error = null
                        message = "同期を解除しました。"
                    }
                }) { Text("解除する") }
            },
            dismissButton = { TextButton(onClick = { confirmingClear = false }) { Text("やめる") } },
        )
    }
}
