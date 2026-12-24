package app.quik.ui

import android.content.pm.ApplicationInfo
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
import app.quik.container
import app.quik.shared.data.FlushOutcome
import app.quik.shared.data.ReplicationStatus
import app.quik.shared.db.OutboxEntity
import app.quik.shared.db.OutboxKind
import app.quik.shared.sync.SyncSettings
import kotlinx.coroutines.launch

/** The settings: the server, and the changes that wait for it (docs/android.md, "設定"). */
@Composable
fun SettingsScreen(
    nav: Navigator,
    modifier: Modifier = Modifier,
) {
    SubScreen("設定", nav::back, modifier) {
        Column(modifier = Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(Tokens.spacingSm)) {
            ServerSection()
            PendingSection()
        }
    }
}

private fun FlushOutcome.message(): String? =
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

private suspend fun forgetServer(container: AppContainer) {
    container.replicator.forget()
    container.search.forget()
}

private fun OutboxEntity.label(): String =
    when (kind) {
        OutboxKind.CREATE_MEMO -> "メモの記録"
        OutboxKind.EDIT_MEMO -> "メモの本文の変更"
        OutboxKind.ARCHIVE_MEMO -> "メモのアーカイブ"
        OutboxKind.DELETE_MEMO -> "メモの削除"
        OutboxKind.REMOVE_ATTACHMENT -> "添付を外す"
        OutboxKind.MEMO_TO_TASK -> "メモをToDoにする"
        OutboxKind.CREATE_TASK -> "ToDoの追加"
        OutboxKind.PATCH_TASK -> "ToDoの変更"
        OutboxKind.LEGACY_PUSH -> "以前の版のメモの送信"
        OutboxKind.LEGACY_DELETE -> "以前の版で削除したメモ"
        else -> kind
    }

/** The changes that have not reached the server. Refused ones wait here for the user. */
@Composable
private fun PendingSection() {
    val container = LocalContext.current.container
    val scope = rememberCoroutineScope()
    val status by container.replicator.observeStatus().collectAsState(initial = ReplicationStatus(null, null, false, emptyList()))
    var discarding by remember { mutableStateOf<OutboxEntity?>(null) }
    var error by remember { mutableStateOf<String?>(null) }

    Text("まだ送っていない変更", style = MaterialTheme.typography.labelLarge)
    if (status.pending.isEmpty()) {
        Text("ありません。", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        return
    }
    val waiting = status.pending.count { !it.failed }
    if (waiting > 0) {
        Text(
            "${waiting}件が送信を待っています。通信できるようになり、アプリを開いたときに送ります。",
            style = MaterialTheme.typography.bodyMedium,
        )
    }
    status.failed.forEach { entry ->
        Card(onClick = null) {
            Text("${entry.label()}（${formatTime(entry.createdAt)}）", style = MaterialTheme.typography.bodyMedium)
            Text(
                entry.lastError ?: "サーバーが受け付けませんでした。",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.error,
            )
            Row(horizontalArrangement = Arrangement.spacedBy(Tokens.spacingSm)) {
                TextButton(onClick = { scope.launch { error = container.replicator.retry(entry.seq).message() } }) { Text("もう一度送る") }
                TextButton(onClick = { discarding = entry }) { Text("取り消す") }
            }
        }
    }
    error?.let { ErrorBanner(it) }

    discarding?.let { entry ->
        AlertDialog(
            onDismissRequest = { discarding = null },
            title = { Text("この変更を取り消しますか") },
            text = {
                Text(
                    "「${entry.label()}」を送らずに捨て、端末の内容をサーバーの内容に戻します。" +
                        "サーバーに届いていないメモは、端末からも消えます。",
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    discarding = null
                    scope.launch { error = container.replicator.discard(entry.seq).message() }
                }) { Text("取り消す", color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = { TextButton(onClick = { discarding = null }) { Text("やめる") } },
        )
    }
}
