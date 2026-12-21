package app.quik.ui

import android.Manifest
import android.os.Build
import android.text.format.DateFormat
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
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
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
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
import androidx.core.content.edit
import app.quik.AppContainer
import app.quik.R
import app.quik.container
import app.quik.shared.db.DeliveryEntity
import app.quik.shared.db.MemoWithDetails
import app.quik.shared.db.toModel
import app.quik.shared.inbox.JudgeOutcome
import app.quik.shared.model.DeliveryStatus
import app.quik.shared.model.MemoState
import app.quik.shared.model.memoState
import app.quik.shared.sync.SyncEngine
import app.quik.shared.task.ConvertOutcome
import coil3.compose.AsyncImage
import kotlinx.coroutines.async
import kotlinx.coroutines.launch
import java.io.File

/** How much of its width a card must be swiped, so that scrolling does not make tasks. */
private const val SWIPE_PART = 0.4f

fun MemoState.label(): String =
    when (this) {
        MemoState.UNPROCESSED -> "未処理"
        MemoState.AWAITING_CONFIRMATION -> "確認待ち"
        MemoState.PENDING -> "送信待ち"
        MemoState.SENT -> "送信済み"
        MemoState.FAILED -> "失敗"
    }

private fun DeliveryStatus.label(): String =
    when (this) {
        DeliveryStatus.AWAITING_CONFIRMATION -> "確認待ち"
        DeliveryStatus.PENDING -> "送信待ち"
        DeliveryStatus.SENT -> "送信済み"
        DeliveryStatus.FAILED -> "失敗"
    }

private fun MemoWithDetails.state() = memoState(deliveries.map { it.toModel() })

private fun MemoWithDetails.title(): String =
    memo.body
        .lines()
        .firstOrNull()
        ?.take(80)
        ?.ifBlank { null }
        ?: if (attachments.isNotEmpty()) "添付 ${attachments.size}件" else "（空のメモ）"

@Composable
internal fun formatTime(millis: Long): String {
    val context = LocalContext.current
    return DateFormat.getMediumDateFormat(context).format(millis) + " " + DateFormat.getTimeFormat(context).format(millis)
}

/** Ids of the enabled rules that have a fuzzy condition; a delivery awaiting confirmation by one was routed by the LLM. */
@Composable
private fun rememberLlmRuleIds(): Set<String> {
    val rules by LocalContext.current.container.db
        .ruleDao()
        .observeAll()
        .collectAsState(initial = emptyList())
    return remember(rules) {
        rules
            .map { it.toModel() }
            .filter { it.enabled && it.usesLlm }
            .map { it.id }
            .toSet()
    }
}

private fun DeliveryEntity.awaitsByLlm(llmRuleIds: Set<String>) =
    status == DeliveryStatus.AWAITING_CONFIRMATION.name && ruleId?.let { it in llmRuleIds } == true

private fun JudgeOutcome.message(): String? =
    when (this) {
        is JudgeOutcome.Routed -> "LLMの判定で転送先が決まりました。内容を確かめて、送信を承認してください。"
        JudgeOutcome.NoMatch -> "LLMの判定では、当たるルールがありませんでした。"
        JudgeOutcome.NoCandidates -> "このメモについて判定できる、自然文の条件のルールがありません。"
        JudgeOutcome.Skipped -> null
        is JudgeOutcome.Unavailable -> "LLMの判定を得られませんでした。$message"
    }

@Composable
fun InboxScreen(nav: Navigator) {
    val context = LocalContext.current
    val notices = LocalNotices.current
    val reachable = rememberReachable()
    var titling by remember { mutableStateOf<String?>(null) }
    val container = context.container
    val memos by container.db
        .memoDao()
        .observeInbox()
        .collectAsState(initial = emptyList())
    var filter by remember { mutableStateOf<MemoState?>(null) }
    val llmRuleIds = rememberLlmRuleIds()
    val notificationLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {}

    LaunchedEffect(Unit) {
        // Pending sends may have been postponed by the system; register them again (design.md, Risks).
        container.db
            .deliveryDao()
            .withStatus(DeliveryStatus.PENDING.name)
            .forEach { container.scheduler.schedule(it.id) }
        val prefs = context.getSharedPreferences("inbox", android.content.Context.MODE_PRIVATE)
        if (Build.VERSION.SDK_INT >= 33 && !prefs.getBoolean("notificationAsked", false)) {
            prefs.edit { putBoolean("notificationAsked", true) }
            notificationLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }

    TabScreen(Screen.Tab.INBOX, nav, actions = {
        TextButton(onClick = { nav.go(Screen.Archive) }) { Text("アーカイブ", color = MaterialTheme.colorScheme.onSurfaceVariant) }
    }) {
        val states = memos.map { it.state() }
        val awaiting = states.count { it == MemoState.AWAITING_CONFIRMATION }
        val failed = states.count { it == MemoState.FAILED }
        if (awaiting + failed > 0) {
            Text(
                listOfNotNull(
                    "確認待ち ${awaiting}件".takeIf { awaiting > 0 },
                    "失敗 ${failed}件".takeIf { failed > 0 },
                ).joinToString("・"),
                style = MaterialTheme.typography.labelLarge,
                color = if (failed > 0) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        Row(modifier = Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(Tokens.spacingSm)) {
            FilterChip(selected = filter == null, onClick = { filter = null }, label = { Text("すべて") })
            MemoState.entries.forEach { state ->
                FilterChip(selected = filter == state, onClick = { filter = state }, label = { Text(state.label()) })
            }
        }
        val shown = memos.filter { filter == null || it.state() == filter }
        Column(modifier = Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(Tokens.spacingSm)) {
            if (shown.isEmpty()) Text("メモはありません。", color = MaterialTheme.colorScheme.onSurfaceVariant)
            shown.forEach { item ->
                key(item.memo.id) {
                    // A memo without text has no title to take, so the user is asked for one.
                    val convert: suspend () -> Boolean = {
                        if (!reachable) {
                            notices.show("通信できないので、ToDoにはできません。")
                            false
                        } else if (item.memo.body.isBlank()) {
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
                            llmRuleIds,
                            onOpen = { nav.go(Screen.MemoDetail(item.memo.id)) },
                            onConvert = press.takeIf { reachable },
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
    llmRuleIds: Set<String>,
    onOpen: () -> Unit,
    /** Null while the server cannot be reached. */
    onConvert: (() -> Unit)?,
) {
    val state = item.state()
    // The swipe has a way without a gesture: an action a screen reader offers.
    val actions = listOfNotNull(onConvert?.let { CustomAccessibilityAction("ToDoにする") { true.also { _ -> it() } } })
    Card(onClick = onOpen, modifier = Modifier.semantics { customActions = actions }) {
        Text(item.title(), style = MaterialTheme.typography.bodyMedium, maxLines = 2)
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Tokens.spacingSm)) {
            StatusChip(state.label(), isError = state == MemoState.FAILED)
            if (state == MemoState.AWAITING_CONFIRMATION && item.deliveries.any { it.awaitsByLlm(llmRuleIds) }) {
                StatusChip("LLMの判定")
            }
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

/**
 * Turns a memo into a task and says what happened. Returns whether the memo left the Inbox. It goes on when the
 * screen is left, so a memo is not half converted.
 */
private suspend fun convertToTask(
    container: AppContainer,
    notices: Notices,
    memoId: String,
    title: String? = null,
): Boolean {
    val outcome = container.scope.async { container.taskMaker.fromMemo(memoId, title) }.await()
    notices.show(
        when (outcome) {
            is ConvertOutcome.Done ->
                when {
                    !outcome.created -> "このメモは、もうToDoになっています（${outcome.task.status.label()}）"
                    outcome.archived -> "ToDoにしました"
                    else -> "ToDoにしました。送信が終わるまで、メモはInboxに残ります"
                }
            is ConvertOutcome.Failed -> "ToDoにできませんでした。${outcome.cause.message}"
            ConvertOutcome.Gone -> "このメモは削除されています"
        },
    )
    return outcome is ConvertOutcome.Done && outcome.archived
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

@Composable
fun MemoDetailScreen(
    id: String,
    nav: Navigator,
    modifier: Modifier = Modifier,
    chooseDestination: Boolean = false,
) {
    val context = LocalContext.current
    val container = context.container
    val scope = rememberCoroutineScope()
    val details by container.db
        .memoDao()
        .observeMemo(id)
        .collectAsState(initial = null)
    val destinations by container.destinations.observeAll().collectAsState(initial = emptyList())
    var choosing by remember(id) { mutableStateOf(chooseDestination) }
    var body by remember(id) { mutableStateOf<String?>(null) }
    var editable by remember(id) { mutableStateOf(false) }
    val syncConfigured = remember { container.syncSettings.load() != null }
    val llmRuleIds = rememberLlmRuleIds()
    var judging by remember(id) { mutableStateOf(false) }
    var judgeMessage by remember(id) { mutableStateOf<String?>(null) }
    val notices = LocalNotices.current
    val reachable = rememberReachable()
    var converting by remember(id) { mutableStateOf(false) }
    var titling by remember(id) { mutableStateOf(false) }
    val convert: (String?) -> Unit = { title ->
        converting = true
        scope.launch {
            // What was typed but not saved belongs to the task too.
            body?.takeIf { editable && it != details?.memo?.body }?.let { container.inbox.updateBody(id, it) }
            if (convertToTask(container, notices, id, title)) nav.back()
            converting = false
        }
    }

    LaunchedEffect(details) {
        val d = details ?: return@LaunchedEffect
        editable = container.inbox.canEdit(id)
        if (body == null) body = d.memo.body
    }

    SubScreen("メモ", nav::back, modifier) {
        val d = details
        if (d == null) {
            Text("このメモは削除されました。", color = MaterialTheme.colorScheme.onSurfaceVariant)
            return@SubScreen
        }
        Column(modifier = Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(Tokens.spacingSm)) {
            d.deliveries.filter { it.status == DeliveryStatus.FAILED.name }.forEach { failed ->
                val name = destinations.find { it.id == failed.destinationId }?.name ?: "転送先"
                ErrorBanner("${name}への送信に失敗しました: ${failed.lastError ?: "不明な理由"}")
            }
            Text(
                formatTime(d.memo.createdAt),
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            OutlinedTextField(
                value = body ?: d.memo.body,
                onValueChange = { body = it },
                enabled = editable,
                modifier = Modifier.fillMaxWidth().heightIn(min = Tokens.minTouch),
                textStyle = MaterialTheme.typography.bodyLarge,
                supportingText = { if (!editable) Text("送信待ちまたは送信済みのため編集できません。") },
            )
            if (editable && body != null && body != d.memo.body) {
                Button(onClick = { scope.launch { container.inbox.updateBody(id, body!!) } }) { Text("本文を保存") }
            }
            if (d.memo.archivedAt == null) {
                OutlinedButton(
                    enabled = reachable && !converting,
                    onClick = { if ((body ?: d.memo.body).isBlank()) titling = true else convert(null) },
                ) { Text(if (converting) "ToDoにしています…" else "ToDoにする") }
                if (!reachable) StatusText("通信できないので、ToDoにはできません。")
            }
            if (d.attachments.isNotEmpty()) {
                Row(
                    modifier = Modifier.horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(Tokens.spacingSm),
                ) {
                    d.attachments.forEach { a ->
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            if (a.mimeType.startsWith("image/")) {
                                AsyncImage(
                                    model = File(a.path),
                                    contentDescription = a.fileName,
                                    contentScale = ContentScale.Crop,
                                    modifier = Modifier.size(Tokens.thumbnail).clip(MaterialTheme.shapes.medium),
                                )
                            } else {
                                Card(onClick = null, modifier = Modifier.size(Tokens.thumbnail)) {
                                    Text(if (a.mimeType.startsWith("video/")) "動画" else "PDF", style = MaterialTheme.typography.labelLarge)
                                }
                            }
                            if (editable) {
                                TextButton(onClick = { scope.launch { container.inbox.removeAttachment(id, a.id) } }) { Text("外す") }
                            }
                        }
                    }
                }
            }
            if (syncConfigured && d.attachments.any { it.sizeBytes > SyncEngine.MAX_ATTACHMENT_BYTES }) {
                Text(
                    "25MBを超える添付は同期されず、この端末にだけ残ります。",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }

            Text("転送先", style = MaterialTheme.typography.labelLarge)
            if (d.deliveries.isEmpty()) Text("まだ振り分けていません。", color = MaterialTheme.colorScheme.onSurfaceVariant)
            d.deliveries.forEach { delivery ->
                val status = DeliveryStatus.valueOf(delivery.status)
                Card(onClick = null) {
                    Text(destinations.find { it.id == delivery.destinationId }?.name ?: "（削除された転送先）")
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Tokens.spacingSm)) {
                        StatusChip(status.label(), isError = status == DeliveryStatus.FAILED)
                        if (delivery.awaitsByLlm(llmRuleIds)) StatusChip("LLMの判定")
                        delivery.sentAt?.let { Text(formatTime(it), style = MaterialTheme.typography.labelSmall) }
                    }
                    if (delivery.awaitsByLlm(llmRuleIds)) {
                        Text(
                            "LLMの判定で決まった転送先です。承認するまで送りません。",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    if (status == DeliveryStatus.FAILED) {
                        TextButton(onClick = { scope.launch { container.inbox.retry(delivery.id) } }) { Text("再送") }
                    }
                }
            }
            // inbox spec, "利用者による再判定": only for an unprocessed memo, and only while a rule could be judged.
            if (d.deliveries.isEmpty() && d.memo.archivedAt == null && llmRuleIds.isNotEmpty()) {
                OutlinedButton(enabled = !judging, onClick = {
                    judging = true
                    judgeMessage = "LLMに判定を求めています。"
                    scope.launch {
                        judgeMessage = container.inbox.judge(id).message()
                        judging = false
                    }
                }) { Text("LLMで判定する") }
            }
            judgeMessage?.let { Text(it, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant) }
            val awaiting = d.deliveries.any { it.status == DeliveryStatus.AWAITING_CONFIRMATION.name }
            Row(horizontalArrangement = Arrangement.spacedBy(Tokens.spacingSm)) {
                if (awaiting) {
                    Button(onClick = { scope.launch { container.inbox.confirm(id) } }) { Text("送信") }
                    OutlinedButton(onClick = { scope.launch { container.inbox.keepInInbox(id) } }) { Text("Inboxに残す") }
                }
                if (d.memo.archivedAt == null) {
                    OutlinedButton(onClick = { choosing = true }) { Text(if (awaiting) "転送先を変える" else "転送先を選んで送る") }
                }
            }
            TextButton(onClick = {
                scope.launch {
                    container.inbox.delete(id)
                    nav.back()
                }
            }) { Text("このメモを削除", color = MaterialTheme.colorScheme.error) }
        }

        if (titling) {
            TaskTitleDialog(onDismiss = { titling = false }) { title ->
                titling = false
                convert(title)
            }
        }

        if (choosing) {
            AlertDialog(
                onDismissRequest = { choosing = false },
                title = { Text("転送先を選ぶ") },
                text = {
                    Column {
                        if (destinations.isEmpty()) Text("転送先がありません。メニューの「転送先」から追加してください。")
                        destinations.forEach { dest ->
                            TextButton(
                                onClick = {
                                    choosing = false
                                    scope.launch {
                                        if (d.deliveries.any { it.status == DeliveryStatus.AWAITING_CONFIRMATION.name }) {
                                            container.inbox.changeDestination(id, dest.id)
                                        } else {
                                            container.inbox.route(id, dest.id)
                                        }
                                    }
                                },
                                modifier = Modifier.fillMaxWidth(),
                            ) { Text(dest.name, modifier = Modifier.fillMaxWidth()) }
                        }
                    }
                },
                confirmButton = {},
                dismissButton = { TextButton(onClick = { choosing = false }) { Text("やめる") } },
            )
        }
    }
}

@Composable
fun ArchiveScreen(
    nav: Navigator,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    val memos by context.container.db
        .memoDao()
        .observeArchive()
        .collectAsState(initial = emptyList())
    val destinations by context.container.destinations
        .observeAll()
        .collectAsState(initial = emptyList())
    SubScreen("アーカイブ", nav::back, modifier) {
        Column(modifier = Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(Tokens.spacingSm)) {
            if (memos.isEmpty()) Text("送信を終えたメモや、ToDoにしたメモはまだありません。", color = MaterialTheme.colorScheme.onSurfaceVariant)
            memos.forEach { item ->
                // Without a send, the memo was archived because it became a task, here or in the web app.
                val how =
                    item.deliveries
                        .joinToString("、") { d -> destinations.find { it.id == d.destinationId }?.name ?: "削除された転送先" }
                        .ifEmpty { "送信なし" }
                Card(onClick = { nav.go(Screen.MemoDetail(item.memo.id)) }) {
                    Text(item.title(), style = MaterialTheme.typography.bodyMedium, maxLines = 2)
                    Text(
                        "$how ・ ${formatTime(item.deliveries.mapNotNull { it.sentAt }.maxOrNull() ?: item.memo.archivedAt!!)}",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }
    }
}
