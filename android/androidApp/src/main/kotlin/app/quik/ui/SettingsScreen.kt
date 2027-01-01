package app.quik.ui

import android.content.Intent
import android.content.pm.ApplicationInfo
import android.provider.Settings
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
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
import app.quik.AppContainer
import app.quik.clip.CopyWatchService
import app.quik.container
import app.quik.shared.data.FlushOutcome
import app.quik.shared.data.ReplicationStatus
import app.quik.shared.sync.SyncSettings
import kotlinx.coroutines.launch

/** The settings: the server, and how many changes wait for it (docs/android.md, "設定"). */
@Composable
fun SettingsScreen(
    nav: Navigator,
    modifier: Modifier = Modifier,
) {
    SubScreen("設定", nav::back, modifier) {
        Column(modifier = Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(Tokens.spacingSm)) {
            ServerSection()
            PendingSummary(nav)
            CopyWatchSection()
        }
    }
}

internal fun FlushOutcome.message(): String? =
    when (this) {
        FlushOutcome.Done -> null
        FlushOutcome.NotConfigured -> "サーバーが設定されていません。"
        is FlushOutcome.Stopped -> cause.message
    }

/** Where the server is and how the app gets in. */
@Composable
private fun ServerSection() {
    val context = LocalContext.current
    val container = context.container
    val scope = rememberCoroutineScope()
    // Debug builds may talk to a development server on this machine over http.
    val allowLocalHttp = remember { context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0 }
    var saved by remember { mutableStateOf(container.serverSettings.load()) }
    var url by remember { mutableStateOf(saved?.serverUrl.orEmpty()) }
    var clientId by remember { mutableStateOf(saved?.clientId.orEmpty()) }
    var clientSecret by remember { mutableStateOf(saved?.clientSecret.orEmpty()) }
    var message by remember { mutableStateOf<String?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var confirmingClear by remember { mutableStateOf(false) }
    var confirmingSwitch by remember { mutableStateOf<SyncSettings?>(null) }
    val status by container.replicator.observeStatus().collectAsState(initial = ReplicationStatus(null, null, false, emptyList()))

    val apply: (SyncSettings) -> Unit = { next ->
        scope.launch {
            // The copy belongs to the old server: a new one is read from the start.
            if (saved != null && saved?.serverUrl != next.serverUrl) forgetServer(container)
            container.serverSettings.save(next)
            saved = next
            url = next.serverUrl
            error = null
            message = "サーバーの設定を保存しました。"
            error = container.replicator.refresh().message()
        }
    }

    Text("サーバー", style = MaterialTheme.typography.labelLarge)
    Text(
        "メモとToDoはJottossのサーバーに直接書きます。通信できないあいだは端末に残し、次にアプリを開いたときに送ります。",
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
                else -> {
                    val next = SyncSettings(normalized, clientId.trim(), clientSecret.trim())
                    if (saved != null && saved?.serverUrl != next.serverUrl && status.pending.isNotEmpty()) {
                        confirmingSwitch = next
                    } else {
                        apply(next)
                    }
                }
            }
        }) { Text("保存") }
        if (saved != null) {
            OutlinedButton(onClick = {
                scope.launch {
                    error = null
                    message = "サーバーと通信しています。"
                    error = container.replicator.refresh().message()
                    message = if (error == null) "サーバーの内容を読み込みました。" else null
                }
            }) { Text("今すぐ読み込む") }
        }
    }
    if (saved != null) {
        Text(
            status.lastPullAt?.let { "最後にサーバーから読み込んだ日時: ${formatTime(it)}" } ?: "まだサーバーから読み込んでいません。",
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        if (error == null) status.lastError?.let { ErrorBanner("直近の通信に失敗しました: $it") }
        TextButton(onClick = { confirmingClear = true }) { Text("サーバーの設定を消す") }
    }
    error?.let { ErrorBanner(it) }
    message?.let { Text(it, style = MaterialTheme.typography.bodyMedium) }

    confirmingSwitch?.let { next ->
        AlertDialog(
            onDismissRequest = { confirmingSwitch = null },
            title = { Text("別のサーバーに切り替えますか") },
            text = { Text("まだ送っていない変更が${status.pending.size}件あります。切り替えると、この変更は送られずに消えます。") },
            confirmButton = {
                TextButton(onClick = {
                    confirmingSwitch = null
                    apply(next)
                }) { Text("切り替える", color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = { TextButton(onClick = { confirmingSwitch = null }) { Text("やめる") } },
        )
    }

    if (confirmingClear) {
        val pending = status.pending.size
        AlertDialog(
            onDismissRequest = { confirmingClear = false },
            title = { Text("サーバーの設定を消しますか") },
            text = {
                Text(
                    "この端末のメモとToDoの写しを消します。サーバーの内容は残ります。" +
                        if (pending > 0) "まだ送っていない変更が${pending}件あり、これは消えます。" else "",
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    confirmingClear = false
                    scope.launch {
                        forgetServer(container)
                        container.serverSettings.clear()
                        saved = null
                        url = ""
                        clientId = ""
                        clientSecret = ""
                        error = null
                        message = "サーバーの設定を消しました。"
                    }
                }) { Text("消す", color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = { TextButton(onClick = { confirmingClear = false }) { Text("やめる") } },
        )
    }
}

/** Whether the URLs copied in other apps go to Jottoss (docs/android.md, "コピーしたURLを送る"). Off until turned on. */
@Composable
private fun CopyWatchSection() {
    val context = LocalContext.current
    val on by CopyWatchService.running.collectAsState()
    Text("コピーしたURL", style = MaterialTheme.typography.labelLarge)
    Text(
        "ほかのアプリでコピーしたURLを、メモとして自動で送ります。URLの無いコピーは送りません。" +
            "パスワード管理アプリなどが機密の印を付けたコピーは読みません。",
        style = MaterialTheme.typography.labelSmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
    if (on) {
        Text(
            "オンです。コピーを読むたびに、Jottossがクリップボードを読んだことをAndroidが知らせます。",
            style = MaterialTheme.typography.bodyMedium,
        )
        OutlinedButton(onClick = { CopyWatchService.turnOff() }) { Text("オフにする") }
    } else {
        Text(
            "オフです。オンにするには、ユーザー補助の設定で「コピーしたURLを送る」を選びます。",
            style = MaterialTheme.typography.bodyMedium,
        )
        OutlinedButton(onClick = {
            context.startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }) { Text("ユーザー補助の設定を開く") }
    }
}

private suspend fun forgetServer(container: AppContainer) {
    container.replicator.forget()
    container.search.forget()
}

/** What waits for the server. The refused changes are settled in their own screen, which the band in the lists opens too. */
@Composable
private fun PendingSummary(nav: Navigator) {
    val container = LocalContext.current.container
    val status by container.replicator.observeStatus().collectAsState(initial = ReplicationStatus(null, null, false, emptyList()))
    Text("まだ送っていない変更", style = MaterialTheme.typography.labelLarge)
    val waiting = status.pending.count { !it.failed }
    val refused = status.failed.size
    if (waiting == 0 && refused == 0) {
        Text("ありません。", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        return
    }
    if (waiting > 0) {
        Text(
            "${waiting}件が送信を待っています。通信できるようになり、アプリを開いたときに送ります。",
            style = MaterialTheme.typography.bodyMedium,
        )
    }
    if (refused > 0) TextButton(onClick = { nav.go(Screen.Unsent) }) { Text("送れなかった変更（${refused}件）を開く") }
}
