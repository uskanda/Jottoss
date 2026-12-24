package app.quik.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import app.quik.R
import app.quik.container
import app.quik.shared.sync.ApiFailure
import app.quik.shared.sync.MemoDto
import app.quik.shared.task.SearchHit
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private const val DEBOUNCE_MILLIS = 300L

private enum class HitKind(
    val label: String,
) {
    ALL("すべて"),
    MEMO("メモ"),
    TASK("ToDo"),
    ;

    fun takes(hit: SearchHit) =
        when (this) {
            ALL -> true
            MEMO -> hit is SearchHit.OfMemo
            TASK -> hit is SearchHit.OfTask
        }
}

/**
 * One word over memos and tasks in every state, on the server; offline, on the copy on the device (docs/android.md,
 * "探す"). It opens from the search field of メモ and 今やる, with the keyboard up.
 */
@Composable
fun SearchScreen(nav: Navigator) {
    val container = LocalContext.current.container
    val scope = rememberCoroutineScope()
    val keyboard = LocalSoftwareKeyboardController.current
    val state by container.search.state.collectAsState()
    val online by container.connectivity.online.collectAsState()
    var text by rememberSaveable { mutableStateOf("") }
    var kind by rememberSaveable { mutableStateOf(HitKind.ALL) }
    var retries by remember { mutableIntStateOf(0) }
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { if (text.isEmpty()) focus.requestFocus() }

    // Also runs on coming back from a result, so what was changed there shows.
    LaunchedEffect(text, online, retries) {
        if (text.isNotBlank()) delay(DEBOUNCE_MILLIS)
        container.search.search(text)
    }

    SubScreen("探す", nav::back) {
        OutlinedTextField(
            value = text,
            onValueChange = { text = it },
            modifier = Modifier.fillMaxWidth().focusRequester(focus).semantics { contentDescription = "メモとToDoを探す" },
            placeholder = { Text("メモとToDoの言葉") },
            leadingIcon = { Icon(painterResource(R.drawable.ic_search), contentDescription = null) },
            singleLine = true,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(onSearch = { keyboard?.hide() }),
        )
        Row(horizontalArrangement = Arrangement.spacedBy(Tokens.spacingSm)) {
            HitKind.entries.forEach { FilterChip(selected = kind == it, onClick = { kind = it }, label = { Text(it.label) }) }
        }
        val failure = state.failure
        val hits = state.hits
        if (failure?.failure == ApiFailure.NOT_CONFIGURED) {
            Text("探す先はJottossのサーバーです。サーバーを設定すると、ここで探せます。", style = MaterialTheme.typography.bodyMedium)
            Button(onClick = { nav.go(Screen.Settings) }) { Text("サーバーを設定する") }
            return@SubScreen
        }
        if (failure != null) {
            ServerNotice(
                offline = failure.failure == ApiFailure.OFFLINE,
                message = failure.message.orEmpty(),
                detail = "この端末にあるメモと、今やるのToDoから探しました。".takeIf { state.fromDevice },
                loading = state.loading,
                onRetry = { retries++ },
            )
        }
        val shown = hits?.filter(kind::takes)
        when {
            shown == null ->
                when {
                    state.loading -> StatusText("探しています…")
                    failure == null -> StatusText("寝かせや完了、アーカイブしたメモも含めて探します。")
                }
            shown.isEmpty() -> StatusText("「${state.query}」を含む${if (kind == HitKind.ALL) "もの" else kind.label}はありません。")
            else -> {
                StatusText("${shown.size}件")
                // Another word or kind is another list, and starts at its top.
                val rows = key(state.query, kind) { rememberLazyListState() }
                LazyColumn(state = rows, modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(Tokens.spacingSm)) {
                    items(shown, key = { it.key() }) { hit ->
                        HitCard(hit) {
                            when (hit) {
                                is SearchHit.OfTask -> nav.go(Screen.TaskDetail(hit.task))
                                is SearchHit.OfMemo ->
                                    scope.launch {
                                        // A memo in the copy on the device opens as in the memo list; one not there yet is shown as found.
                                        val here = container.db.memoDao().getMemo(hit.memo.id) != null
                                        nav.go(if (here) Screen.MemoDetail(hit.memo.id) else Screen.FoundMemo(hit.memo))
                                    }
                            }
                        }
                    }
                }
            }
        }
    }
}

private fun SearchHit.key() =
    when (this) {
        is SearchHit.OfTask -> "task-${task.id}"
        is SearchHit.OfMemo -> "memo-${memo.id}"
    }

private fun MemoDto.title() =
    body.lineSequence().firstOrNull { it.isNotBlank() }?.trim()
        ?: if (attachments.isNotEmpty()) "添付 ${attachments.size}件" else "（空のメモ）"

private fun MemoDto.stateLabel(): String = if (archivedAt != null) "アーカイブ" else "メモ一覧"

@Composable
private fun HitCard(
    hit: SearchHit,
    onClick: () -> Unit,
) = Card(onClick) {
    val (kind, title, state) =
        when (hit) {
            is SearchHit.OfTask -> Triple("ToDo", hit.task.title, hit.task.status.label())
            is SearchHit.OfMemo -> Triple("メモ", hit.memo.title(), hit.memo.stateLabel())
        }
    Text(title, style = MaterialTheme.typography.bodyMedium, maxLines = 3)
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Tokens.spacingSm)) {
        StatusChip(kind)
        StatusChip(state)
        Text(
            formatTime(hit.createdAtMillis),
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

/** A memo as the server has it. It is off this device, so it can be read but not changed here. */
@Composable
fun FoundMemoScreen(
    memo: MemoDto,
    nav: Navigator,
) = SubScreen("メモ", nav::back) {
    Column(modifier = Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(Tokens.spacingSm)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Tokens.spacingSm)) {
            StatusChip(memo.stateLabel())
            Text(
                formatTime(memo.createdAt),
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        SelectionContainer { Text(memo.body.ifBlank { "（本文はありません）" }, style = MaterialTheme.typography.bodyLarge) }
        if (memo.attachments.isNotEmpty()) Text("添付 ${memo.attachments.size}件はサーバーにあります。", style = MaterialTheme.typography.bodyMedium)
        StatusText("この端末の写しにまだ無いメモです。サーバーにある内容を出しています。")
    }
}
