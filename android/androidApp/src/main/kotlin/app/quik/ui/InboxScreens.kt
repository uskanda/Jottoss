package app.quik.ui

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.SwipeToDismissBox
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberSwipeToDismissBoxState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import app.quik.AppContainer
import app.quik.R
import app.quik.container
import app.quik.shared.data.ReplicationStatus
import app.quik.shared.db.AttachmentEntity
import app.quik.shared.db.MemoWithDetails
import app.quik.shared.db.tagList
import app.quik.shared.model.EntryPoint
import app.quik.shared.model.label
import app.quik.shared.text.shortTime
import coil3.compose.AsyncImage
import kotlinx.coroutines.launch
import java.io.File

/** How much of its width a card must be swiped, so that scrolling does not make tasks. */
private const val SWIPE_PART = 0.4f

private fun MemoWithDetails.title(): String =
    memo.body
        .lines()
        .firstOrNull()
        ?.take(80)
        ?.ifBlank { null }
        ?: if (attachments.isNotEmpty()) "添付 ${attachments.size}件" else "（空のメモ）"

/** A time in the short Japanese form of the lists: 「今日 9:41」「昨日 21:05」「12/24」. */
internal fun formatTime(millis: Long): String = shortTime(millis)

/** The ids of memos and tasks with changes the server has not taken yet. */
@Composable
private fun rememberUnsent(container: AppContainer): Set<String> {
    val ids by container.db
        .outboxDao()
        .observeTargets()
        .collectAsState(initial = emptyList())
    return ids.toSet()
}

/** The ids of memos whose change the server refused; they wait in 送れなかった変更. */
@Composable
private fun rememberRefused(container: AppContainer): Set<String> {
    val status by container.replicator.observeStatus().collectAsState(initial = ReplicationStatus(null, null, false, emptyList()))
    return status.failed.map { it.targetId }.toSet()
}

/**
 * The memos not archived, newest first, or the archived ones (docs/android.md, "メモ"). Both lists are the copy on the
 * device.
 */
@Composable
fun InboxScreen(nav: Navigator) {
    val context = LocalContext.current
    val notices = LocalNotices.current
    var titling by remember { mutableStateOf<String?>(null) }
    val container = context.container
    val memos by container.db
        .memoDao()
        .observeInbox()
        .collectAsState(initial = emptyList())
    val unsent = rememberUnsent(container)
    val refused = rememberRefused(container)
    val status by container.replicator.observeStatus().collectAsState(initial = ReplicationStatus(null, null, false, emptyList()))
    var archive by rememberSaveable { mutableStateOf(false) }

    TabScreen(Screen.Tab.INBOX, nav) {
        SearchField(nav)
        Row(horizontalArrangement = Arrangement.spacedBy(Tokens.spacingSm)) {
            FilterChip(selected = !archive, onClick = { archive = false }, label = { Text("メモ") })
            FilterChip(selected = archive, onClick = { archive = true }, label = { Text("アーカイブ") })
        }
        StatusBand(
            nav,
            status.offline,
            status.pending.size - status.failed.size,
            status.failed.size,
            status.lastError,
            status.lastPullAt,
            onRetry = container::refresh,
        )
        if (archive) {
            ArchiveList(nav)
            return@TabScreen
        }
        Column(modifier = Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(Tokens.spacingSm)) {
            if (memos.isEmpty()) Text("メモはありません。", color = MaterialTheme.colorScheme.onSurfaceVariant)
            memos.forEach { item ->
                key(item.memo.id) {
                    // A memo without text has no title to take, so the user is asked for one.
                    val convert: suspend () -> Boolean = {
                        if (item.memo.body.isBlank()) {
                            titling = item.memo.id
                            false
                        } else {
                            convertToTask(container, notices, item.memo.id)
                        }
                    }
                    val press: () -> Unit = { container.scope.launch { convert() } }
                    SwipeToTask(onSwipe = convert) {
                        InboxCard(
                            item,
                            unsent = item.memo.id in unsent,
                            refused = item.memo.id in refused,
                            onOpen = { nav.go(Screen.MemoDetail(item.memo.id)) },
                            onConvert = press,
                        )
                    }
                }
            }
        }
    }

    titling?.let { id ->
        TaskTitleDialog(onDismiss = { titling = null }) { title ->
            titling = null
            container.scope.launch { convertToTask(container, notices, id, title) }
        }
    }
}

@Composable
private fun InboxCard(
    item: MemoWithDetails,
    unsent: Boolean,
    refused: Boolean,
    onOpen: () -> Unit,
    onConvert: () -> Unit,
) {
    // The swipe has a way without a gesture: an action a screen reader offers.
    val actions = listOf(CustomAccessibilityAction("ToDoにする") { true.also { onConvert() } })
    Card(onClick = onOpen, modifier = Modifier.semantics { customActions = actions }) {
        Text(item.title(), style = MaterialTheme.typography.bodyMedium, maxLines = 2)
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Tokens.spacingSm)) {
            unsentLabel(unsent, refused)?.let { StatusChip(it) }
            item.memo.tags
                .tagList()
                .forEach { StatusChip("#$it") }
            Text(
                formatTime(item.memo.createdAt),
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

/** A card that becomes a task when it is swiped to the right. [onSwipe] returns false to put the card back. */
@Composable
private fun SwipeToTask(
    onSwipe: suspend () -> Boolean,
    content: @Composable () -> Unit,
) {
    val scope = rememberCoroutineScope()
    val state = rememberSwipeToDismissBoxState(positionalThreshold = { width -> width * SWIPE_PART })
    SwipeToDismissBox(
        state = state,
        backgroundContent = {
            Surface(
                color = MaterialTheme.colorScheme.secondaryContainer,
                contentColor = MaterialTheme.colorScheme.onSecondaryContainer,
                shape = MaterialTheme.shapes.medium,
                modifier = Modifier.fillMaxSize(),
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = Tokens.spacingMd),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(Tokens.spacingSm),
                ) {
                    Icon(painterResource(R.drawable.ic_todo), contentDescription = null)
                    Text("ToDoにする", style = MaterialTheme.typography.labelLarge)
                }
            }
        },
        enableDismissFromEndToStart = false,
        onDismiss = { scope.launch { if (!onSwipe()) state.reset() } },
    ) { content() }
}

/** Turns a memo into a task and archives it; offline, both wait on the device. Returns whether it worked. */
private suspend fun convertToTask(
    container: AppContainer,
    notices: Notices,
    memoId: String,
    title: String? = null,
): Boolean {
    val taskId = container.memos.toTask(memoId, title)
    if (taskId == null) {
        notices.show("このメモは削除されています")
        return false
    }
    notices.show("ToDoにしました", action = "元に戻す") {
        container.scope.launch { container.memos.setArchived(memoId, false) }
    }
    return true
}

@Composable
private fun TaskTitleDialog(
    onDismiss: () -> Unit,
    onTitle: (String) -> Unit,
) {
    var title by remember { mutableStateOf("") }
    val focus = remember { FocusRequester() }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("ToDoにする") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(Tokens.spacingSm)) {
                Text("本文のないメモなので、何をするかを1行で書いてください。", style = MaterialTheme.typography.bodyMedium)
                OutlinedTextField(
                    title,
                    { title = it },
                    label = { Text("タイトル") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth().focusRequester(focus),
                )
            }
            LaunchedEffect(Unit) { focus.requestFocus() }
        },
        confirmButton = { TextButton(enabled = title.isNotBlank(), onClick = { onTitle(title.trim()) }) { Text("ToDoにする") } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("やめる") } },
    )
}

/** An image of an attachment: the file on the device, or the server's copy fetched when shown. */
@Composable
private fun AttachmentImage(attachment: AttachmentEntity) {
    val container = LocalContext.current.container
    val file by produceState<File?>(null, attachment.id, attachment.path) { value = container.remoteFiles.fileFor(attachment) }
    val shown = file
    if (shown != null) {
        AsyncImage(
            model = shown,
            contentDescription = attachment.fileName,
            contentScale = ContentScale.Crop,
            modifier = Modifier.size(Tokens.thumbnail).clip(MaterialTheme.shapes.medium),
        )
    } else {
        Card(onClick = null, modifier = Modifier.size(Tokens.thumbnail)) {
            Text("画像", style = MaterialTheme.typography.labelLarge)
        }
    }
}

@Composable
fun MemoDetailScreen(
    id: String,
    nav: Navigator,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    val container = context.container
    val scope = rememberCoroutineScope()
    val details by container.db
        .memoDao()
        .observeMemo(id)
        .collectAsState(initial = null)
    var body by remember(id) { mutableStateOf<String?>(null) }
    val notices = LocalNotices.current
    var titling by remember(id) { mutableStateOf(false) }
    var confirmingDelete by remember(id) { mutableStateOf(false) }
    val unsent = id in rememberUnsent(container)
    val refused = id in rememberRefused(container)
    val convert: (String?) -> Unit = { title ->
        scope.launch {
            // What was typed but not saved belongs to the task too.
            body?.takeIf { it != details?.memo?.body }?.let { container.memos.updateBody(id, it) }
            if (convertToTask(container, notices, id, title)) nav.back()
        }
    }

    LaunchedEffect(details) {
        val d = details ?: return@LaunchedEffect
        if (body == null) body = d.memo.body
    }

    SubScreen("メモ", nav::back, modifier) {
        val d = details
        if (d == null) {
            Text("このメモは削除されました。", color = MaterialTheme.colorScheme.onSurfaceVariant)
            return@SubScreen
        }
        Column(modifier = Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(Tokens.spacingSm)) {
            val entry = EntryPoint.entries.find { it.name == d.memo.entryPoint }?.label()
            Text(
                listOfNotNull(formatTime(d.memo.createdAt), entry, unsentLabel(unsent, refused)).joinToString("・"),
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            OutlinedTextField(
                value = body ?: d.memo.body,
                onValueChange = { body = it },
                modifier = Modifier.fillMaxWidth().heightIn(min = Tokens.minTouch),
                textStyle = MaterialTheme.typography.bodyLarge,
            )
            if (body != null && body != d.memo.body) {
                Button(onClick = { scope.launch { container.memos.updateBody(id, body!!) } }) { Text("本文を保存") }
            }
            val tags = d.memo.tags.tagList()
            if (tags.isNotEmpty()) {
                Row(horizontalArrangement = Arrangement.spacedBy(Tokens.spacingSm)) { tags.forEach { StatusChip("#$it") } }
            }
            if (d.attachments.isNotEmpty()) {
                Row(
                    modifier = Modifier.horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(Tokens.spacingSm),
                ) {
                    d.attachments.forEach { a ->
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            if (a.mimeType.startsWith("image/")) {
                                AttachmentImage(a)
                            } else {
                                Card(onClick = null, modifier = Modifier.size(Tokens.thumbnail)) {
                                    Text(if (a.mimeType.startsWith("video/")) "動画" else "PDF", style = MaterialTheme.typography.labelLarge)
                                }
                            }
                            TextButton(onClick = { scope.launch { container.memos.removeAttachment(id, a.id) } }) { Text("外す") }
                        }
                    }
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(Tokens.spacingSm)) {
                if (d.memo.archivedAt == null) {
                    OutlinedButton(onClick = { if ((body ?: d.memo.body).isBlank()) titling = true else convert(null) }) {
                        Text("ToDoにする")
                    }
                    OutlinedButton(onClick = {
                        scope.launch {
                            container.memos.setArchived(id, true)
                            nav.back()
                            notices.show("アーカイブしました", action = "元に戻す") {
                                container.scope.launch { container.memos.setArchived(id, false) }
                            }
                        }
                    }) { Text("アーカイブ") }
                } else {
                    OutlinedButton(onClick = { scope.launch { container.memos.setArchived(id, false) } }) { Text("メモ一覧に戻す") }
                }
            }
            TextButton(onClick = { confirmingDelete = true }) { Text("このメモを削除", color = MaterialTheme.colorScheme.error) }
        }

        if (titling) {
            TaskTitleDialog(onDismiss = { titling = false }) { title ->
                titling = false
                convert(title)
            }
        }

        if (confirmingDelete) {
            AlertDialog(
                onDismissRequest = { confirmingDelete = false },
                title = { Text("メモを削除しますか") },
                text = { Text("サーバーからも消え、元に戻せません。このメモから作ったメディアとブックマークは残ります。") },
                confirmButton = {
                    TextButton(onClick = {
                        confirmingDelete = false
                        scope.launch {
                            container.memos.delete(id)
                            nav.back()
                        }
                    }) { Text("削除する", color = MaterialTheme.colorScheme.error) }
                },
                dismissButton = { TextButton(onClick = { confirmingDelete = false }) { Text("やめる") } },
            )
        }
    }
}

/** The archived memos and the memos made into tasks, newest first. */
@Composable
private fun ArchiveList(nav: Navigator) {
    val context = LocalContext.current
    val memos by context.container.db
        .memoDao()
        .observeArchive()
        .collectAsState(initial = emptyList())
    Column(modifier = Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(Tokens.spacingSm)) {
        if (memos.isEmpty()) Text("アーカイブしたメモや、ToDoにしたメモはまだありません。", color = MaterialTheme.colorScheme.onSurfaceVariant)
        memos.forEach { item ->
            Card(onClick = { nav.go(Screen.MemoDetail(item.memo.id)) }) {
                Text(item.title(), style = MaterialTheme.typography.bodyMedium, maxLines = 2)
                Text(
                    formatTime(item.memo.archivedAt ?: item.memo.createdAt),
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}
