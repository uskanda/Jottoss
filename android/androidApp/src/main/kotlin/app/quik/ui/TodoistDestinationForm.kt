package app.quik.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import app.quik.container
import app.quik.shared.model.Destination
import app.quik.shared.model.DestinationConfig
import app.quik.shared.model.Secrets
import app.quik.shared.todoist.TODOIST_API_TOKEN
import app.quik.shared.todoist.TodoistError
import app.quik.shared.todoist.parseLabels
import app.quik.shared.todoist.validateTodoist
import kotlinx.coroutines.launch
import java.util.UUID

/** The kinds of destination the user can add. */
enum class DestinationKind(
    val label: String,
    val supporting: String,
) {
    WEBHOOK("Webhook", "任意のURLへ、メモをJSONで送ります。"),
    TODOIST("Todoist", "メモ1件を、タスク1件として追加します。"),
    NOTION("Notion", "ページの末尾に足すか、データソースに行を追加します。"),
    GOOGLE_DRIVE("Google Drive", "本文と添付を、フォルダーにファイルとして置きます。"),
    LOCAL_MEDIA("端末への保存", "画像と動画を、この端末の写真と動画のフォルダーに保存します。"),
}

/** One radio row per kind (shown only while adding a destination). */
@Composable
fun DestinationKindPicker(
    selected: DestinationKind?,
    onPick: (DestinationKind) -> Unit,
) {
    Text("種類", style = MaterialTheme.typography.labelLarge)
    Column(modifier = Modifier.selectableGroup()) {
        DestinationKind.entries.forEach { kind ->
            RadioRow(kind.label, kind.supporting, selected == kind) { onPick(kind) }
        }
    }
}

@Composable
internal fun RadioRow(
    title: String,
    supporting: String?,
    selected: Boolean,
    onClick: () -> Unit,
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = Tokens.minTouch)
                .selectable(selected = selected, role = Role.RadioButton, onClick = onClick),
    ) {
        RadioButton(selected = selected, onClick = null)
        Column {
            Text(title, style = MaterialTheme.typography.bodyMedium)
            if (supporting != null) {
                Text(supporting, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

/** Todoist's API counts priority upwards (4 is the most urgent); its apps show that as "優先度1". */
private val PRIORITIES =
    listOf(
        4 to "優先度1（最も高い）",
        3 to "優先度2",
        2 to "優先度3",
        1 to "優先度4（通常）",
    )

/** The line a destination list row shows for a Todoist destination. */
fun DestinationConfig.Todoist.todoistSummary(): String = "Todoist / " + if (projectId.isNullOrBlank()) "既定のプロジェクト" else "プロジェクト $projectId"

/** The fields of a Todoist destination (todoist-destination spec). */
@Composable
fun ColumnScope.TodoistDestinationForm(
    id: String?,
    nav: Navigator,
) {
    val container = LocalContext.current.container
    val scope = rememberCoroutineScope()
    var name by remember { mutableStateOf("") }
    var token by remember { mutableStateOf("") }
    var storedToken by remember { mutableStateOf<String?>(null) }
    var projectId by remember { mutableStateOf("") }
    var sectionId by remember { mutableStateOf("") }
    var labels by remember { mutableStateOf("") }
    var priority by remember { mutableIntStateOf(1) }
    var errors by remember { mutableStateOf(emptyList<TodoistError>()) }

    LaunchedEffect(id) {
        if (id == null) return@LaunchedEffect
        val d = container.destinations.get(id) ?: return@LaunchedEffect
        val config = d.config as? DestinationConfig.Todoist ?: return@LaunchedEffect
        name = d.name
        projectId = config.projectId.orEmpty()
        sectionId = config.sectionId.orEmpty()
        labels = config.labels.joinToString("、")
        priority = config.priority
        storedToken =
            container.destinations
                .secrets(id)
                ?.values
                ?.get(TODOIST_API_TOKEN)
    }

    OutlinedTextField(name, { name = it }, label = { Text("名前") }, modifier = Modifier.fillMaxWidth(), singleLine = true)
    OutlinedTextField(
        token,
        { token = it },
        label = { Text("APIトークン") },
        supportingText = {
            Text(
                if (storedToken != null && token.isEmpty()) {
                    "保存済み ••••••（変えるときだけ入力します）"
                } else {
                    "Todoistの設定の「連携機能」で発行できます。この端末の中に暗号化して保存します。"
                },
            )
        },
        visualTransformation = PasswordVisualTransformation(),
        // Without the password type the keyboard shows the value in its suggestions and may learn it.
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
        modifier = Modifier.fillMaxWidth(),
        singleLine = true,
    )
    OutlinedTextField(
        projectId,
        { projectId = it },
        label = { Text("プロジェクトのID（任意）") },
        supportingText = { Text("空にすると、Todoistの既定のプロジェクトに追加します。") },
        modifier = Modifier.fillMaxWidth(),
        singleLine = true,
    )
    OutlinedTextField(
        sectionId,
        { sectionId = it },
        label = { Text("セクションのID（任意）") },
        modifier = Modifier.fillMaxWidth(),
        singleLine = true,
    )
    OutlinedTextField(
        labels,
        { labels = it },
        label = { Text("ラベル（任意）") },
        supportingText = { Text("複数のラベルは「、」で区切ります。") },
        modifier = Modifier.fillMaxWidth(),
        singleLine = true,
    )
    Text("優先度", style = MaterialTheme.typography.labelLarge)
    Column(modifier = Modifier.selectableGroup()) {
        PRIORITIES.forEach { (value, label) ->
            RadioRow(label, null, priority == value) { priority = value }
        }
    }
    Text(
        "添付のファイルはTodoistへ送りません。件数とファイル名をタスクの説明に書きます。",
        style = MaterialTheme.typography.labelSmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )

    errors.forEach { ErrorBanner(it.message()) }

    Button(onClick = {
        val newToken = token.trim().ifEmpty { storedToken.orEmpty() }
        errors = validateTodoist(name, newToken.isNotEmpty(), projectId, sectionId, priority)
        if (errors.isNotEmpty()) return@Button
        val destination =
            Destination(
                id = id ?: UUID.randomUUID().toString(),
                name = name.trim(),
                config =
                    DestinationConfig.Todoist(
                        projectId = projectId.trim().ifEmpty { null },
                        sectionId = sectionId.trim().ifEmpty { null },
                        labels = parseLabels(labels),
                        priority = priority,
                    ),
                needsSecretInput = false,
            )
        scope.launch {
            container.destinations.save(destination, Secrets(mapOf(TODOIST_API_TOKEN to newToken)))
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

private fun TodoistError.message(): String =
    when (this) {
        TodoistError.BlankName -> "名前を入力してください。"
        TodoistError.BlankToken -> "APIトークンを入力してください。"
        TodoistError.InvalidProjectId -> "プロジェクトのIDは、英数字だけで入力してください。"
        TodoistError.InvalidSectionId -> "セクションのIDは、英数字だけで入力してください。"
        TodoistError.InvalidPriority -> "優先度を選んでください。"
    }
