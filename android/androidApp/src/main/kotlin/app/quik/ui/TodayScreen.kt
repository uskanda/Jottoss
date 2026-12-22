package app.quik.ui

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import app.quik.R
import app.quik.container
import app.quik.shared.task.Task
import app.quik.shared.task.TaskEdit
import app.quik.shared.task.TaskFailure
import app.quik.shared.task.TaskStatus
import kotlinx.coroutines.async
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

fun TaskStatus.label(): String =
    when (this) {
        TaskStatus.ACTIVE -> "今やる"
        TaskStatus.DORMANT -> "寝かせ"
        TaskStatus.SOMEDAY -> "いつか"
        TaskStatus.DONE -> "完了"
        TaskStatus.DROPPED -> "捨てた"
    }

/** Whether a call to the server is worth pressing. With a network but no answer, the call itself says so. */
@Composable
fun rememberReachable(): Boolean {
    val online by LocalContext.current.container.connectivity.online
        .collectAsState()
    return online
}

/** The active tasks: add one on top, check one off (docs/android.md, "今やる"). */
@Composable
fun TodayScreen(nav: Navigator) {
    val context = LocalContext.current
    val container = context.container
    val notices = LocalNotices.current
    val state by container.today.state.collectAsState()
    val online by container.connectivity.online.collectAsState()
    val canAct = online && !state.offline
    val refresh: () -> Unit = { container.scope.launch { container.today.refresh() } }

    // Read when the tab opens, when the user comes back to the app, and when the network returns.
    LifecycleResumeEffect(online) {
        refresh()
        onPauseOrDispose {}
    }

    TabScreen(Screen.Tab.TODAY, nav, actions = {
        if (state.dormantCount > 0) {
            TextButton(onClick = { openWebPage(context, "/dormant", notices) }) {
                Text("寝かせ ${state.dormantCount}", color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }) {
        val failure = state.failure
        if (failure?.failure == TaskFailure.NOT_CONFIGURED) {
            Text("ToDoはJottossのサーバーに置きます。同期を設定すると、ここで使えます。", style = MaterialTheme.typography.bodyMedium)
            Button(onClick = { nav.go(Screen.SyncSettings) }) { Text("同期を設定する") }
            return@TabScreen
        }
        val rows = rememberLazyListState()
        AddTask(enabled = canAct, onAdded = { rows.animateScrollToItem(0) })
        if (failure != null) {
            ServerNotice(
                offline = failure.failure == TaskFailure.OFFLINE,
                message = failure.message.orEmpty(),
                detail =
                    state.readAt?.takeIf { state.tasks != null && state.offline }?.let {
                        "${formatTime(it)}に読んだ一覧です。つながるまで、入れる・直す・完了はできません。"
                    },
                loading = state.loading,
                onRetry = refresh,
            )
        }
        if (state.reviewPending) {
            Card(onClick = { openWebPage(context, "/review", notices) }) {
                Text("今週の見直しがあります。", style = MaterialTheme.typography.bodyMedium)
                Text("ブラウザで開く", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary)
            }
        }
        val tasks = state.tasks
        // A keyed list holds its first row in place, which would hide a newer task above the top.
        SideEffect { if (!rows.canScrollBackward) rows.requestScrollToItem(0) }
        when {
            tasks == null -> if (state.loading) StatusText("読み込み中…")
            tasks.isEmpty() -> StatusText("今やるものはありません。思いついたら1行で入れてください。")
            else ->
                LazyColumn(state = rows, modifier = Modifier.fillMaxWidth().weight(1f)) {
                    items(tasks, key = { it.id }) { task ->
                        TaskRow(
                            task = task,
                            busy = task.id in state.busy,
                            canComplete = canAct,
                            onOpen = { nav.go(Screen.TaskDetail(task)) },
                            onComplete = { container.scope.launch { completeWithUndo(container, notices, task) } },
                            modifier = Modifier.animateItem(),
                        )
                    }
                }
        }
    }
}

private suspend fun completeWithUndo(
    container: app.quik.AppContainer,
    notices: Notices,
    task: Task,
) {
    if (!container.today.complete(task.id)) return
    notices.show("完了にしました", action = "元に戻す") {
        container.scope.launch { container.today.restore(task.id) }
    }
}

@Composable
private fun AddTask(
    enabled: Boolean,
    onAdded: suspend () -> Unit,
) {
    val container = LocalContext.current.container
    val scope = rememberCoroutineScope()
    var title by rememberSaveable { mutableStateOf("") }
    var adding by remember { mutableStateOf(false) }
    val ready = enabled && !adding && title.isNotBlank()
    val submit: () -> Unit = {
        if (ready) {
            adding = true
            scope.launch {
                // The call goes on when the tab is left; the text stays until the server has the task.
                val sent = title
                if (container.scope.async { container.today.add(sent.trim()) }.await()) {
                    title = title.withoutSent(sent)
                    adding = false
                    onAdded()
                }
                adding = false
            }
        }
    }
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Tokens.spacingSm)) {
        OutlinedTextField(
            value = title,
            onValueChange = { title = it },
            modifier = Modifier.weight(1f).semantics { contentDescription = "ToDoを1行で入れる" },
            placeholder = { Text("思いついたことを1行で") },
            singleLine = true,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
            keyboardActions = KeyboardActions(onDone = { submit() }),
        )
        Button(onClick = submit, enabled = ready) { Text("入れる") }
    }
}

@Composable
private fun TaskRow(
    task: Task,
    busy: Boolean,
    canComplete: Boolean,
    onOpen: () -> Unit,
    onComplete: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val alpha by animateFloatAsState(if (busy) BUSY_ALPHA else 1f)
    Column(modifier = modifier) {
        Row(modifier = Modifier.alpha(alpha), verticalAlignment = Alignment.CenterVertically) {
            CheckButton(task.title, done = busy, enabled = canComplete && !busy, onClick = onComplete)
            Column(
                modifier =
                    Modifier
                        .weight(1f)
                        .heightIn(min = Tokens.minTouch)
                        .clickable(onClickLabel = "開く", onClick = onOpen)
                        .padding(horizontal = Tokens.spacingSm, vertical = Tokens.spacingSm),
                verticalArrangement = Arrangement.Center,
            ) {
                Text(task.title, style = MaterialTheme.typography.bodyMedium)
                val meta = task.meta()
                if (meta.isNotEmpty()) {
                    Text(meta, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
        HorizontalDivider(thickness = Dp.Hairline, color = MaterialTheme.colorScheme.outlineVariant)
    }
}

/** Tags and dates in one quiet line. A date that has passed looks like any other (docs/design-system.md, "方向性"). */
fun Task.meta(): String =
    listOfNotNull(
        tags.takeIf { it.isNotEmpty() }?.joinToString(" ") { "#$it" },
        hardDue?.let { "期限 $it" },
        softTarget?.let { "目安 $it" },
    ).joinToString("・")

@Composable
private fun CheckButton(
    title: String,
    done: Boolean,
    enabled: Boolean,
    onClick: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val outline =
        if (done) {
            colors.primary
        } else if (enabled) {
            colors.outline
        } else {
            colors.outlineVariant
        }
    Box(
        modifier =
            Modifier
                .size(Tokens.minTouch)
                .clip(CircleShape)
                .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
                .semantics { contentDescription = "「$title」を完了にする" },
        contentAlignment = Alignment.Center,
    ) {
        Box(
            modifier =
                Modifier
                    .size(24.dp)
                    .clip(CircleShape)
                    .background(if (done) colors.primary else colors.surfaceContainer)
                    .border(2.dp, outline, CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            if (done) {
                Icon(
                    painterResource(R.drawable.ic_check),
                    contentDescription = null,
                    tint = colors.onPrimary,
                    modifier = Modifier.size(16.dp),
                )
            }
        }
    }
}

/** One task: its text and dates, done, and back into 今やる. Projects and tags are edited in the PWA. */
@Composable
fun TaskDetailScreen(
    task: Task,
    nav: Navigator,
) {
    val container = LocalContext.current.container
    val notices = LocalNotices.current
    val scope = rememberCoroutineScope()
    val reachable = rememberReachable()
    var title by remember(task.id) { mutableStateOf(task.title) }
    var memo by remember(task.id) { mutableStateOf(task.memo.orEmpty()) }
    var hardDue by remember(task.id) { mutableStateOf(task.hardDue) }
    var softTarget by remember(task.id) { mutableStateOf(task.softTarget) }
    var working by remember(task.id) { mutableStateOf(false) }
    var error by remember(task.id) { mutableStateOf<String?>(null) }
    var confirmingMemo by remember(task.id) { mutableStateOf(false) }
    val edit = TaskEdit(title.trim(), memo.trim().ifEmpty { null }, hardDue, softTarget)
    val changed = edit != TaskEdit(task.title, task.memo, task.hardDue, task.softTarget)
    val canAct = reachable && !working

    /** Runs one call; the screen closes when it worked, and keeps what was typed when it did not. */
    fun act(
        call: suspend () -> Boolean,
        done: () -> Unit,
    ) {
        working = true
        error = null
        scope.launch {
            val worked = container.scope.async { call() }.await()
            working = false
            if (worked) {
                nav.back()
                done()
            } else {
                error =
                    container.today.state.value.failure
                        ?.message
            }
        }
    }

    SubScreen("ToDo", nav::back) {
        Column(modifier = Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(Tokens.spacingSm)) {
            StatusChip(task.status.label())
            OutlinedTextField(title, { title = it }, label = { Text("タイトル") }, modifier = Modifier.fillMaxWidth())
            OutlinedTextField(memo, { memo = it }, label = { Text("メモ") }, minLines = 3, modifier = Modifier.fillMaxWidth())
            DateField("期限", hardDue) { hardDue = it }
            DateField("目安", softTarget) { softTarget = it }
            Text(
                "期限は本当の締切です。付けたタスクは寝かせに移りません。",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            error?.let { ErrorBanner(it) }
            if (!reachable) StatusText("通信できないので、直す・完了はできません。")
            Row(horizontalArrangement = Arrangement.spacedBy(Tokens.spacingSm)) {
                Button(
                    enabled = canAct && changed && edit.title.isNotEmpty(),
                    onClick = { act({ container.today.edit(task.id, edit) }) { notices.show("保存しました") } },
                ) { Text("保存する") }
                if (task.status != TaskStatus.ACTIVE) {
                    OutlinedButton(
                        enabled = canAct,
                        onClick = { act({ container.today.restore(task.id) }) { notices.show("今やるに戻しました") } },
                    ) { Text("今やるに戻す") }
                }
                if (task.status != TaskStatus.DONE && task.status != TaskStatus.DROPPED) {
                    OutlinedButton(enabled = canAct, onClick = {
                        act({ container.today.complete(task.id) }) {
                            // From another state 今やる is the only way back, so the undo is offered for an active task.
                            if (task.status == TaskStatus.ACTIVE) {
                                notices.show("完了にしました", action = "元に戻す") {
                                    container.scope.launch { container.today.restore(task.id) }
                                }
                            } else {
                                notices.show("完了にしました")
                            }
                        }
                    }) { Text("完了にする") }
                }
            }
            TextButton(enabled = canAct, onClick = { confirmingMemo = true }) { Text("メモに戻す") }
        }
    }

    // Going back to a memo deletes the task, so it is asked first (the PWA asks the same).
    if (confirmingMemo) {
        AlertDialog(
            onDismissRequest = { confirmingMemo = false },
            title = { Text("メモに戻しますか") },
            text = {
                val what =
                    if (task.sourceMemoId != null) "ToDoにする前のメモに戻します" else "タイトルだけをメモに残します"
                Text("「${task.title}」を消して、$what。メモ欄・期限・プロジェクト・タグは消え、元に戻せません。")
            },
            confirmButton = {
                TextButton(onClick = {
                    confirmingMemo = false
                    act({ container.today.toMemo(task.id) != null }) {
                        notices.show("メモに戻しました")
                        // The memo was made on the server; the next sync brings it to this device.
                        container.scope.launch { container.sync.run() }
                    }
                }) { Text("メモに戻す") }
            },
            dismissButton = { TextButton(onClick = { confirmingMemo = false }) { Text("ToDoのまま残す") } },
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun DateField(
    label: String,
    value: String?,
    onChange: (String?) -> Unit,
) {
    var picking by remember { mutableStateOf(false) }
    Row(horizontalArrangement = Arrangement.spacedBy(Tokens.spacingSm), verticalAlignment = Alignment.CenterVertically) {
        OutlinedButton(onClick = { picking = true }) { Text(if (value == null) "${label}を付ける" else "$label $value") }
        if (value != null) TextButton(onClick = { onChange(null) }) { Text("${label}を外す") }
    }
    if (picking) {
        // The picker counts days in UTC, whatever the time zone of the device.
        val chosen =
            rememberDatePickerState(
                value?.let {
                    LocalDate
                        .parse(it)
                        .atStartOfDay(ZoneOffset.UTC)
                        .toInstant()
                        .toEpochMilli()
                },
            )
        DatePickerDialog(
            onDismissRequest = { picking = false },
            confirmButton = {
                TextButton(enabled = chosen.selectedDateMillis != null, onClick = {
                    picking = false
                    onChange(
                        chosen.selectedDateMillis?.let {
                            Instant
                                .ofEpochMilli(it)
                                .atOffset(ZoneOffset.UTC)
                                .toLocalDate()
                                .toString()
                        },
                    )
                }) { Text("決める") }
            },
            dismissButton = { TextButton(onClick = { picking = false }) { Text("やめる") } },
        ) { DatePicker(chosen) }
    }
}

private const val BUSY_ALPHA = 0.5f
