package app.quik.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.selection.selectableGroup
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
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import app.quik.container
import app.quik.shared.model.Destination
import app.quik.shared.model.DestinationConfig
import app.quik.shared.model.NotionTarget
import app.quik.shared.model.Secrets
import app.quik.shared.notion.NOTION_TOKEN
import app.quik.shared.notion.NotionError
import app.quik.shared.notion.normalizeNotionId
import app.quik.shared.notion.validateNotion
import kotlinx.coroutines.launch
import java.util.UUID

/** The line a destination list row shows for a Notion destination. */
fun DestinationConfig.Notion.notionSummary(): String =
    when (target) {
        NotionTarget.PAGE -> "Notion / ページへ追記"
        NotionTarget.DATA_SOURCE -> "Notion / データソースに行を追加"
    }

/** The fields of a Notion destination (notion-destination spec). */
@Composable
fun ColumnScope.NotionDestinationForm(
    id: String?,
    nav: Navigator,
) {
    val container = LocalContext.current.container
    val scope = rememberCoroutineScope()
    var name by remember { mutableStateOf("") }
    var token by remember { mutableStateOf("") }
    var storedToken by remember { mutableStateOf<String?>(null) }
    var target by remember { mutableStateOf(NotionTarget.PAGE) }
    var targetId by remember { mutableStateOf("") }
    var titleProperty by remember { mutableStateOf("Name") }
    var errors by remember { mutableStateOf(emptyList<NotionError>()) }

    LaunchedEffect(id) {
        if (id == null) return@LaunchedEffect
        val d = container.destinations.get(id) ?: return@LaunchedEffect
        val config = d.config as? DestinationConfig.Notion ?: return@LaunchedEffect
        name = d.name
        target = config.target
        targetId = config.targetId
        titleProperty = config.titleProperty
        storedToken =
            container.destinations
                .secrets(id)
                ?.values
                ?.get(NOTION_TOKEN)
    }

    OutlinedTextField(name, { name = it }, label = { Text("名前") }, modifier = Modifier.fillMaxWidth(), singleLine = true)
    OutlinedTextField(
        token,
        { token = it },
        label = { Text("トークン") },
        supportingText = {
            Text(
                if (storedToken != null && token.isEmpty()) {
                    "保存済み ••••••（変えるときだけ入力します）"
                } else {
                    "Notionで内部用の連携を作ると発行されます。この端末の中に暗号化して保存します。"
                },
            )
        },
        visualTransformation = PasswordVisualTransformation(),
        // Without the password type the keyboard shows the value in its suggestions and may learn it.
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
        modifier = Modifier.fillMaxWidth(),
        singleLine = true,
    )
    Text("書き込み先", style = MaterialTheme.typography.labelLarge)
    Column(modifier = Modifier.selectableGroup()) {
        RadioRow("ページ", "メモを、ページの末尾に足します。", target == NotionTarget.PAGE) { target = NotionTarget.PAGE }
        RadioRow("データソース", "メモ1件を、行1件として追加します。", target == NotionTarget.DATA_SOURCE) {
            target = NotionTarget.DATA_SOURCE
        }
    }
    OutlinedTextField(
        targetId,
        { targetId = it },
        label = { Text(if (target == NotionTarget.PAGE) "ページのID" else "データソースのID") },
        supportingText = { Text("32桁の英数字です。書き込み先を、連携に共有しておきます。") },
        modifier = Modifier.fillMaxWidth(),
        singleLine = true,
    )
    if (target == NotionTarget.DATA_SOURCE) {
        OutlinedTextField(
            titleProperty,
            { titleProperty = it },
            label = { Text("見出しにする項目の名前") },
            supportingText = { Text("メモの本文の最初の行を、この項目に入れます。") },
            modifier = Modifier.fillMaxWidth(),
            singleLine = true,
        )
    }
    Text(
        "添付は1ファイル20MBまでです。超える添付を持つメモは送りません。",
        style = MaterialTheme.typography.labelSmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )

    errors.forEach { ErrorBanner(it.message()) }

    Button(onClick = {
        val newToken = token.trim().ifEmpty { storedToken.orEmpty() }
        errors = validateNotion(name, newToken.isNotEmpty(), target, targetId, titleProperty)
        if (errors.isNotEmpty()) return@Button
        val destination =
            Destination(
                id = id ?: UUID.randomUUID().toString(),
                name = name.trim(),
                config = DestinationConfig.Notion(target, normalizeNotionId(targetId), titleProperty.trim().ifEmpty { "Name" }),
                needsSecretInput = false,
            )
        scope.launch {
            container.destinations.save(destination, Secrets(mapOf(NOTION_TOKEN to newToken)))
            nav.back()
        }
    }) { Text("保存") }
    if (id != null) {
        TextButton(onClick = {
            scope.launch {
                container.destinations.delete(id)
                nav.back()
            }
        }) { Text("この転送先を削除", color = MaterialTheme.colorScheme.error) }
    }
}

private fun NotionError.message(): String =
    when (this) {
        NotionError.BlankName -> "名前を入力してください。"
        NotionError.BlankToken -> "トークンを入力してください。"
        NotionError.InvalidTargetId -> "IDの形が正しくありません。32桁の英数字を入力してください。"
        NotionError.BlankTitleProperty -> "見出しにする項目の名前を入力してください。"
    }
