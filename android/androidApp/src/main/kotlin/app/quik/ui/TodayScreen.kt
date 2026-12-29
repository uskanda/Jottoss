package app.quik.ui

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
import androidx.compose.foundation.lazy.LazyItemScope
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
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.quik.R
import app.quik.container
import app.quik.shared.sync.ApiException
import app.quik.shared.task.RepeatKind
import app.quik.shared.task.Task
import app.quik.shared.task.TaskDateField
import app.quik.shared.task.TaskEdit
import app.quik.shared.task.TaskStatus
import app.quik.shared.task.TodayState
import app.quik.shared.task.repeatForm
import app.quik.shared.task.tokyoDate
import app.quik.shared.text.shortDate
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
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

/**
 * The active tasks: add one on top, check one off (docs/android.md, "今やる"). The list is the copy on the device, so
 * it works offline too: what is done here waits on the device and goes out when the app is back online.
 */
@Composable
fun TodayScreen(nav: Navigator) {
    val context = LocalContext.current
    val container = context.container
    val notices = LocalNotices.current
    val state by container.today.state.collectAsState(initial = TodayState())
    val configured = remember { container.serverSettings.load() != null }

    TabScreen(Screen.Tab.TODAY, nav, actions = {
        if (state.dormantCount > 0) {
            TextButton(onClick = { openWebPage(context, "/dormant", notices) }) {
                Text("寝かせ ${state.dormantCount}", color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }) {
        if (!configured) {
            Text("メモとToDoはJottossのサーバーに置きます。サーバーを設定すると使えます。", style = MaterialTheme.typography.bodyMedium)
            Button(onClick = { nav.go(Screen.Settings) }) { Text("サーバーを設定する") }
            return@TabScreen
        }
        val rows = rememberLazyListState()
        SearchField(nav)
        AddTask(onAdded = { rows.animateScrollToItem(0) })
        StatusBand(nav, state.offline, state.waiting, state.refused, state.failure, state.readAt, onRetry = container::refresh)
        if (state.reviewPending) {
            Card(onClick = { openWebPage(context, "/review", notices) }) {
                Text("今週の見直しがあります。", style = MaterialTheme.typography.bodyMedium)
                Text("ブラウザで開く", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary)
            }
        }
        val tasks = state.tasks
        // A keyed list holds its first row in place, which would hide a newer task above the top.
        SideEffect { if (!rows.canScrollBackward) rows.requestScrollToItem(0) }
        var showUpcoming by rememberSaveable { mutableStateOf(false) }
        if (tasks.isEmpty()) {
            StatusText(if (state.readAt == null) "読み込み中…" else "今やるものはありません。思いついたら1行で入れてください。")
        }
        if (tasks.isNotEmpty() || state.upcoming.isNotEmpty()) {
            LazyColumn(state = rows, modifier = Modifier.fillMaxWidth().weight(1f)) {
                val row: @Composable LazyItemScope.(Task) -> Unit = { task ->
                    TaskRow(
                        task = task,
                        unsent = task.id in state.unsent,
                        refused = task.id in state.refusedTasks,
                        onOpen = { nav.go(Screen.TaskDetail(task)) },
                        onComplete = { container.scope.launch { completeWithUndo(container, notices, task) } },
                        modifier = Modifier.animateItem(),
                    )
                }
                items(tasks, key = { it.id }) { row(it) }
                // Occurrences whose day has not come stay folded away; one done early is checked off here.
                if (state.upcoming.isNotEmpty()) {
                    item(key = "upcoming") {
                        TextButton(
                            onClick = { showUpcoming = !showUpcoming },
                            modifier = Modifier.semantics { stateDescription = if (showUpcoming) "開いている" else "閉じている" },
                        ) {
                            Text(
                                "これから出るもの ${state.upcoming.size}件 ${if (showUpcoming) "▴" else "▾"}",
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                    if (showUpcoming) items(state.upcoming, key = { it.id }) { row(it) }
                }
            }
        }
    }
}

/**
 * One line above a list that says when changes made here have not reached the server, and why. Quiet while everything
 * is sent: the user need not think about where the data is (docs/android.md, "通信できないとき"). A refused change comes
 * first, because nothing sends it again by itself: the band opens the screen where it is settled.
 */
@Composable
fun StatusBand(
    nav: Navigator,
    offline: Boolean,
    waiting: Int,
    refused: Int,
    failure: String?,
    readAt: Long?,
    onRetry: () -> Unit,
) {
    if (waiting == 0 && refused == 0 && failure == null) return
    val unsent = "未送信 ${waiting}件".takeIf { waiting > 0 }
    val read = readAt?.let { "${formatTime(it)}の内容" }
    // A failure while online often names what to do (a rejected token, say), so it is shown whole under the line.
    val problem = failure?.takeIf { !offline }
    val (text, action) =
        when {
            refused > 0 -> listOfNotNull("送れなかった変更 ${refused}件", "オフライン".takeIf { offline }, unsent) to "開く"
            // The count matters more than the time of the copy, so it comes first where the line is cut.
            offline -> listOfNotNull("オフライン", unsent, read) to "再試行"
            unsent != null -> listOfNotNull(unsent, "つながったら送ります".takeIf { problem == null }) to "再試行"
            else -> listOf("サーバーと通信できませんでした") to "再試行"
        }
    val urgent = refused > 0
    Surface(
        onClick = { if (urgent) nav.go(Screen.Unsent) else onRetry() },
        shape = MaterialTheme.shapes.small,
        color = if (urgent) MaterialTheme.colorScheme.errorContainer else MaterialTheme.colorScheme.surfaceVariant,
        contentColor = if (urgent) MaterialTheme.colorScheme.onErrorContainer else MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.fillMaxWidth().heightIn(min = Tokens.minTouch),
    ) {
        Row(
            modifier = Modifier.padding(horizontal = Tokens.spacingMd),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Tokens.spacingSm),
        ) {
            Column(modifier = Modifier.weight(1f).padding(vertical = Tokens.spacingSm)) {
                Text(
                    text.joinToString("・"),
                    style = MaterialTheme.typography.bodyMedium,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                problem?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
            }
            Text(
                action,
                style = MaterialTheme.typography.labelLarge,
                color = if (urgent) LocalContentColor.current else MaterialTheme.colorScheme.primary,
            )
        }
    }
}

private suspend fun completeWithUndo(
    container: app.quik.AppContainer,
    notices: Notices,
    task: Task,
) {
    container.today.complete(task.id)
    notices.show("完了にしました", action = "元に戻す") {
        container.scope.launch { container.today.restore(task.id) }
    }
}

@Composable
private fun AddTask(onAdded: suspend () -> Unit) {
    val container = LocalContext.current.container
    val scope = rememberCoroutineScope()
    var title by rememberSaveable { mutableStateOf("") }
    val submit: () -> Unit = {
        val sent = title.trim()
        if (sent.isNotEmpty()) {
            title = ""
            scope.launch {
                container.scope.async { container.today.add(sent) }.await()
                onAdded()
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
        Button(onClick = submit, enabled = title.isNotBlank()) { Text("入れる") }
    }
}

@Composable
private fun TaskRow(
    task: Task,
    unsent: Boolean,
    refused: Boolean,
    onOpen: () -> Unit,
    onComplete: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(modifier = modifier) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            CheckButton(task.title, done = false, enabled = true, onClick = onComplete)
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
                val meta = listOfNotNull(task.meta().ifEmpty { null }, unsentLabel(unsent, refused)).joinToString("・")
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
        hardDue?.let { "期限 ${shortDate(it)}" },
        softTarget?.let { "目安 ${shortDate(it)}" },
        recurrenceLabel?.let { "繰り返し $it" },
        showFrom?.takeIf { status == TaskStatus.ACTIVE && it > tokyoDate(System.currentTimeMillis()) }?.let { "${shortDate(it)} から出ます" },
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
    var title by remember(task.id) { mutableStateOf(task.title) }
    var memo by remember(task.id) { mutableStateOf(task.memo.orEmpty()) }
    var hardDue by remember(task.id) { mutableStateOf(task.hardDue) }
    var softTarget by remember(task.id) { mutableStateOf(task.softTarget) }
    // A repeating task takes its day from the rule, so the field holds only the day of a task that does not repeat.
    val shownBefore = task.showFrom.takeIf { task.recurrence == null }
    var showFrom by remember(task.id) { mutableStateOf(shownBefore) }
    var working by remember(task.id) { mutableStateOf(false) }
    var skipping by remember(task.id) { mutableStateOf(false) }
    var error by remember(task.id) { mutableStateOf<String?>(null) }
    var confirmingMemo by remember(task.id) { mutableStateOf(false) }
    val original = remember(task.id) { task.repeatForm(tokyoDate(System.currentTimeMillis())) }
    var repeat by remember(task.id) { mutableStateOf(original) }
    val changed =
        title.trim() != task.title ||
            memo.trim().ifEmpty { null } != task.memo ||
            hardDue != task.hardDue ||
            softTarget != task.softTarget ||
            repeat.rule() != original.rule() ||
            (repeat.kind == RepeatKind.NONE && showFrom != shownBefore)
    val canAct = !working

    /** Until the user chooses how the task repeats, the choices start from the date it has now. */
    fun startRepeatFromDates() {
        if (repeat.kind == RepeatKind.NONE) {
            repeat =
                task.copy(hardDue = hardDue, softTarget = softTarget, recurrence = null).repeatForm(tokyoDate(System.currentTimeMillis()))
        }
    }

    /** Saves a change on the device and sends it; the screen closes at once. */
    fun act(
        call: suspend () -> Unit,
        done: () -> Unit,
    ) {
        container.scope.launch { call() }
        nav.back()
        done()
    }

    SubScreen("ToDo", nav::back) {
        Column(modifier = Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(Tokens.spacingSm)) {
            StatusChip(task.status.label())
            OutlinedTextField(title, { title = it }, label = { Text("タイトル") }, modifier = Modifier.fillMaxWidth())
            OutlinedTextField(memo, { memo = it }, label = { Text("メモ") }, minLines = 3, modifier = Modifier.fillMaxWidth())
            DateField("期限", hardDue) {
                hardDue = it
                startRepeatFromDates()
            }
            DateField("目安", softTarget) {
                softTarget = it
                startRepeatFromDates()
            }
            Text(
                "期限は本当の締切です。付けたタスクは寝かせに移りません。",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            if (repeat.kind == RepeatKind.NONE) {
                DateField("今やるに出す日", showFrom) { showFrom = it }
                Text(
                    "付けると、その日まで今やるに出ません。「これから出るもの」にあります。",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            RepeatFields(repeat, onChange = { next ->
                // The date follows the field it is kept in, unless that field already has one.
                if (next.field != repeat.field) {
                    if (next.field == TaskDateField.HARD_DUE && hardDue == null) {
                        hardDue = softTarget
                        softTarget = null
                    } else if (next.field == TaskDateField.SOFT_TARGET && softTarget == null) {
                        softTarget = hardDue
                        hardDue = null
                    }
                }
                repeat = next
            })
            error?.let { ErrorBanner(it) }
            Row(horizontalArrangement = Arrangement.spacedBy(Tokens.spacingSm)) {
                Button(
                    enabled = canAct && changed && title.isNotBlank(),
                    onClick = {
                        val chosen = if (repeat.field == TaskDateField.HARD_DUE) hardDue else softTarget
                        val shown = showFrom.takeIf { repeat.kind == RepeatKind.NONE }
                        error =
                            if (shown != null && hardDue != null && shown > hardDue!!) {
                                "今やるに出す日は、期限より後にできません。"
                            } else {
                                repeat.problem(first = chosen ?: tokyoDate(System.currentTimeMillis()))
                            }
                        if (error == null) {
                            val edit = TaskEdit(title.trim(), memo.trim().ifEmpty { null }, hardDue, softTarget, repeat.rule(), shown)
                            act({ container.today.edit(task, edit) }) { notices.show("保存しました") }
                        }
                    },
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
            if (task.recurrence != null && task.status != TaskStatus.DONE && task.status != TaskStatus.DROPPED) {
                // It can be taken back, so it is not asked first. The server works out the next day, so it waits for it.
                OutlinedButton(enabled = canAct, onClick = {
                    working = true
                    skipping = true
                    error = null
                    // The answer may come after the screen is left, so the notice and its undo do not hang on the screen.
                    container.scope.launch {
                        val answer = runCatching { container.today.skip(task.id) }
                        withContext(Dispatchers.Main) {
                            val open = scope.isActive
                            skipping = false
                            working = false
                            val failure = answer.exceptionOrNull()
                            val moved = answer.getOrNull()
                            if (moved == null) {
                                val why = "飛ばせませんでした。${(failure as? ApiException)?.message.orEmpty()}"
                                if (open) error = why else notices.show(why)
                                return@withContext
                            }
                            val next = (moved.hardDue ?: moved.softTarget)?.let { "次は ${shortDate(it)} です" }.orEmpty()
                            if (open) nav.back()
                            notices.show("この回を飛ばしました。$next", action = "元に戻す") {
                                container.scope.launch {
                                    try {
                                        container.today.skip(task.id, undo = true)
                                    } catch (e: ApiException) {
                                        withContext(Dispatchers.Main) { notices.show("元に戻せませんでした。${e.message}") }
                                    }
                                }
                            }
                        }
                    }
                }) { Text(if (skipping) "飛ばしています…" else "この回を飛ばす") }
                Text(
                    "完了にせず、次の回へ進めます。",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            TextButton(enabled = canAct, onClick = { confirmingMemo = true }) { Text(if (working && !skipping) "メモに戻しています…" else "メモに戻す") }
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
                Text("「${task.title}」を消して、$what。メモ欄・期限・繰り返し・プロジェクト・タグは消え、元に戻せません。")
            },
            confirmButton = {
                TextButton(onClick = {
                    confirmingMemo = false
                    // It deletes the task on the server and cannot be undone, so it waits for the server's answer.
                    working = true
                    error = null
                    scope.launch {
                        try {
                            container.scope.async { container.today.toMemo(task.id) }.await()
                            nav.back()
                            notices.show("メモに戻しました")
                        } catch (e: ApiException) {
                            error = "メモに戻せませんでした。${e.message}"
                        } finally {
                            working = false
                        }
                    }
                }) { Text("メモに戻す") }
            },
            dismissButton = { TextButton(onClick = { confirmingMemo = false }) { Text("ToDoのまま残す") } },
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun DateField(
    label: String,
    value: String?,
    onChange: (String?) -> Unit,
) {
    var picking by remember { mutableStateOf(false) }
    Row(horizontalArrangement = Arrangement.spacedBy(Tokens.spacingSm), verticalAlignment = Alignment.CenterVertically) {
        OutlinedButton(onClick = { picking = true }) { Text(if (value == null) "${label}を付ける" else "$label ${shortDate(value)}") }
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

/** What a row says about its changes: a refused one waits for the user, an unsent one only for the network. */
internal fun unsentLabel(
    unsent: Boolean,
    refused: Boolean,
): String? =
    when {
        refused -> "送れなかった"
        unsent -> "未送信"
        else -> null
    }
