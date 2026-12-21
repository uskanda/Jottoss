package app.quik.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import app.quik.container
import app.quik.shared.model.Destination
import app.quik.shared.model.DestinationConfig
import app.quik.shared.model.Secrets
import app.quik.shared.webhook.TestSendResult
import app.quik.shared.webhook.WebhookConnector
import app.quik.shared.webhook.WebhookError
import app.quik.shared.webhook.validateWebhook
import kotlinx.coroutines.launch
import java.util.UUID

@Composable
fun DestinationsScreen(
    nav: Navigator,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    val destinations by context.container.destinations
        .observeAll()
        .collectAsState(initial = emptyList())
    SubScreen("転送先", nav::back, modifier, actions = {
        TextButton(onClick = { nav.go(Screen.DestinationEdit(null)) }) { Text("追加") }
    }) {
        if (destinations.isEmpty()) {
            Text("転送先はまだありません。「追加」から登録します。", color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        destinations.forEach { d ->
            val summary = d.config.summary()
            ListRow(
                title = d.name,
                supporting = if (d.needsSecretInput) "認証情報の入力が必要 / $summary" else summary,
                onClick = { nav.go(Screen.DestinationEdit(d.id)) },
            )
        }
    }
}

private class HeaderRow(
    name: String,
    val stored: Boolean,
) {
    var name by mutableStateOf(name)
    var value by mutableStateOf("")
}

/** What a destination list row says about where the memo goes. */
private fun DestinationConfig.summary(): String =
    when (this) {
        is DestinationConfig.Webhook -> url
        is DestinationConfig.Todoist -> todoistSummary()
        is DestinationConfig.Notion -> notionSummary()
        is DestinationConfig.GoogleDrive -> "Google Drive / フォルダー「$folderName」"
        is DestinationConfig.LocalMedia -> "端末への保存 / フォルダー「$folderName」"
    }

/** Adds or edits a destination. The kind is chosen when adding and fixed afterwards. */
@Composable
fun DestinationEditScreen(
    id: String?,
    nav: Navigator,
    modifier: Modifier = Modifier,
) {
    val container = LocalContext.current.container
    var kind by remember { mutableStateOf(if (id == null) DestinationKind.WEBHOOK else null) }

    LaunchedEffect(id) {
        if (id == null) return@LaunchedEffect
        kind =
            when (container.destinations.get(id)?.config) {
                is DestinationConfig.Webhook -> DestinationKind.WEBHOOK
                is DestinationConfig.Todoist -> DestinationKind.TODOIST
                is DestinationConfig.Notion -> DestinationKind.NOTION
                is DestinationConfig.GoogleDrive -> DestinationKind.GOOGLE_DRIVE
                is DestinationConfig.LocalMedia -> DestinationKind.LOCAL_MEDIA
                null -> null
            }
    }

    SubScreen(if (id == null) "転送先を追加" else "転送先を編集", nav::back, modifier) {
        Column(
            modifier = Modifier.verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(Tokens.spacingSm),
        ) {
            if (id == null) DestinationKindPicker(kind) { kind = it }
            when (kind) {
                DestinationKind.WEBHOOK -> WebhookDestinationForm(id, nav)
                DestinationKind.TODOIST -> TodoistDestinationForm(id, nav)
                DestinationKind.NOTION -> NotionDestinationForm(id, nav)
                DestinationKind.GOOGLE_DRIVE -> GoogleDriveDestinationForm(id, nav)
                DestinationKind.LOCAL_MEDIA -> LocalMediaDestinationForm(id, nav)
                null -> Unit
            }
        }
    }
}

@Composable
private fun ColumnScope.WebhookDestinationForm(
    id: String?,
    nav: Navigator,
) {
    val context = LocalContext.current
    val container = context.container
    val scope = rememberCoroutineScope()
    var name by remember { mutableStateOf("") }
    var url by remember { mutableStateOf("") }
    val headers = remember { mutableStateListOf<HeaderRow>() }
    var stored by remember { mutableStateOf(Secrets()) }
    var errors by remember { mutableStateOf(emptyList<WebhookError>()) }
    var test by remember { mutableStateOf<TestSendResult?>(null) }
    var testing by remember { mutableStateOf(false) }

    LaunchedEffect(id) {
        if (id == null) return@LaunchedEffect
        val d = container.destinations.get(id) ?: return@LaunchedEffect
        val config = d.config as DestinationConfig.Webhook
        val secrets = container.destinations.secrets(id) ?: Secrets()
        name = d.name
        url = config.url
        stored = secrets
        headers.clear()
        config.headerNames.forEach { headers += HeaderRow(it, stored = it in secrets.values) }
    }

    fun secretsFromInput(): Secrets =
        Secrets(
            headers
                .mapNotNull { row ->
                    val value = row.value.ifEmpty { stored.values[row.name.trim()] ?: "" }
                    if (row.name.isBlank() || value.isEmpty()) null else row.name.trim() to value
                }.toMap(),
        )

    fun config() = DestinationConfig.Webhook(url.trim(), headers.map { it.name.trim() })

    OutlinedTextField(name, { name = it }, label = { Text("名前") }, modifier = Modifier.fillMaxWidth(), singleLine = true)
    OutlinedTextField(
        url,
        { url = it },
        label = { Text("URL") },
        placeholder = { Text("https://example.com/hook") },
        modifier = Modifier.fillMaxWidth(),
        singleLine = true,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
    )
    Text("ヘッダー", style = MaterialTheme.typography.labelLarge)
    headers.forEachIndexed { index, row ->
        OutlinedTextField(
            row.name,
            { row.name = it },
            label = { Text("名前") },
            modifier = Modifier.fillMaxWidth(),
            singleLine = true,
        )
        OutlinedTextField(
            row.value,
            { row.value = it },
            label = { Text("値") },
            supportingText = { if (row.stored && row.value.isEmpty()) Text("保存済み ••••••（変えるときだけ入力します）") },
            visualTransformation = PasswordVisualTransformation(),
            // Without the password type the keyboard shows the value in its suggestions and may learn it.
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
            modifier = Modifier.fillMaxWidth(),
            singleLine = true,
        )
        TextButton(onClick = { headers.removeAt(index) }) { Text("このヘッダーを削除") }
    }
    TextButton(onClick = { headers += HeaderRow("", stored = false) }) { Text("ヘッダーを追加") }

    errors.forEach { ErrorBanner(it.message()) }
    test?.let { r ->
        val text =
            when {
                r.success -> "試験送信に成功しました（状態コード ${r.statusCode}）"
                r.statusCode != null -> "試験送信に失敗しました（状態コード ${r.statusCode}）"
                else -> "試験送信に失敗しました（${r.error}）"
            }
        if (r.success) Text(text, style = MaterialTheme.typography.bodyMedium) else ErrorBanner(text)
    }

    Row(horizontalArrangement = Arrangement.spacedBy(Tokens.spacingSm)) {
        OutlinedButton(
            enabled = !testing,
            onClick = {
                errors = validateWebhook(name.ifBlank { "試験" }, url, headers.map { it.name })
                if (errors.isNotEmpty()) return@OutlinedButton
                testing = true
                scope.launch {
                    val connector = container.connectorFor(config()) as WebhookConnector
                    test = connector.testSend(config(), secretsFromInput(), System.currentTimeMillis())
                    testing = false
                }
            },
        ) { Text(if (testing) "送信中…" else "試験送信") }
        Button(onClick = {
            errors = validateWebhook(name, url, headers.map { it.name })
            if (errors.isNotEmpty()) return@Button
            val secrets = secretsFromInput()
            val destination =
                Destination(
                    id = id ?: UUID.randomUUID().toString(),
                    name = name.trim(),
                    config = config(),
                    needsSecretInput = headers.any { it.name.trim() !in secrets.values },
                )
            scope.launch {
                container.destinations.save(destination, secrets)
                nav.back()
            }
        }) { Text("保存") }
    }
    if (id != null) {
        TextButton(onClick = {
            scope.launch {
                container.destinations.delete(id)
                nav.back()
            }
        }) { Text("この転送先を削除", color = MaterialTheme.colorScheme.error) }
    }
}

private fun WebhookError.message(): String =
    when (this) {
        WebhookError.BlankName -> "名前を入力してください。"
        WebhookError.NotHttps -> "HTTPSのURLが必要です（https:// で始まるURL）。"
        WebhookError.InvalidUrl -> "URLの形式が正しくありません。"
        WebhookError.BlankHeaderName -> "ヘッダーの名前を入力してください。"
    }
