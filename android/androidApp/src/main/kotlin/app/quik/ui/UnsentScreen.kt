package app.quik.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import app.quik.container
import app.quik.shared.data.ReplicationStatus
import app.quik.shared.data.explainRefusal
import app.quik.shared.data.taskId
import app.quik.shared.db.OutboxEntity
import app.quik.shared.db.OutboxKind
import kotlinx.coroutines.launch

internal fun OutboxEntity.label(): String =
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

/**
 * The changes the server refused, each with why and what the user can do (docs/android.md, "送れなかった変更"). They are
 * not sent again by themselves, so they wait here until the user sends one again or gives it up.
 */
@Composable
fun UnsentScreen(nav: Navigator) =
    SubScreen("送れなかった変更", nav::back) {
        val container = LocalContext.current.container
        val scope = rememberCoroutineScope()
        val status by container.replicator.observeStatus().collectAsState(initial = ReplicationStatus(null, null, false, emptyList()))
        var discarding by remember { mutableStateOf<OutboxEntity?>(null) }
        var error by remember { mutableStateOf<String?>(null) }

        if (status.failed.isEmpty()) {
            Text("ありません。サーバーはすべての変更を受け付けました。", style = MaterialTheme.typography.bodyMedium)
            return@SubScreen
        }
        error?.let { ErrorBanner(it) }
        Column(modifier = Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(Tokens.spacingSm)) {
            status.failed.forEach { entry ->
                val refusal = explainRefusal(entry.lastError)
                Card(onClick = null) {
                    Text(entry.label(), style = MaterialTheme.typography.bodyMedium)
                    Text(
                        listOfNotNull(entry.subject(container), formatTime(entry.createdAt)).joinToString("・"),
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Text(refusal.reason, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.error)
                    Text(refusal.next, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Row(horizontalArrangement = Arrangement.spacedBy(Tokens.spacingSm)) {
                        TextButton(onClick = { discarding = entry }) { Text("取り消す") }
                        TextButton(
                            onClick = { scope.launch { error = container.replicator.retry(entry.seq).message() } },
                        ) { Text("もう一度送る") }
                    }
                }
            }
        }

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

/** The first line of the memo or the title of the ToDo the change is about, as the copy on the device has it. */
@Composable
private fun OutboxEntity.subject(container: app.quik.AppContainer): String? {
    val entry = this
    val text by produceState<String?>(null, entry.seq) {
        val task =
            if (entry.kind in TASK_KINDS) {
                container.db
                    .taskDao()
                    .get(entry.taskId())
                    ?.title
            } else {
                null
            }
        value = task ?: container.db
            .memoDao()
            .getMemo(entry.targetId)
            ?.memo
            ?.body
            ?.lineSequence()
            ?.firstOrNull { it.isNotBlank() }
            ?.take(40)
    }
    return text
}

private val TASK_KINDS = setOf(OutboxKind.CREATE_TASK, OutboxKind.PATCH_TASK, OutboxKind.MEMO_TO_TASK)
