package app.quik.ui

import android.content.ActivityNotFoundException
import android.content.Intent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.core.net.toUri
import app.quik.R
import app.quik.container
import app.quik.shared.library.LibraryItem
import app.quik.shared.library.LibraryKind
import app.quik.shared.sync.ApiFailure
import coil3.compose.AsyncImage
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private const val DEBOUNCE_MILLIS = 300L
private val THUMB = 64.dp

/**
 * The media and bookmarks the server took from memos (docs/android.md, "ライブラリ"). They live only on the server, so
 * this tab reads them while the device is online and keeps nothing.
 */
@Composable
fun LibraryScreen(nav: Navigator) {
    val context = LocalContext.current
    val container = context.container
    val notices = LocalNotices.current
    val keyboard = LocalSoftwareKeyboardController.current
    val scope = rememberCoroutineScope()
    val state by container.library.state.collectAsState()
    val online by container.connectivity.online.collectAsState()
    var kind by rememberSaveable { mutableStateOf(LibraryKind.MEDIA) }
    var text by rememberSaveable { mutableStateOf("") }

    // Also runs on coming back to the tab; the store keeps the list already read for the same kind and word.
    LaunchedEffect(kind, text, online) {
        if (text.isNotBlank()) delay(DEBOUNCE_MILLIS)
        container.library.load(kind, text)
    }

    TabScreen(Screen.Tab.LIBRARY, nav, actions = {
        TextButton(onClick = { openWebPage(context, kind.path, notices) }) {
            Text("ブラウザで開く", color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }) {
        Row(horizontalArrangement = Arrangement.spacedBy(Tokens.spacingSm)) {
            LibraryKind.entries.forEach { FilterChip(selected = kind == it, onClick = { kind = it }, label = { Text(it.label) }) }
        }
        OutlinedTextField(
            value = text,
            onValueChange = { text = it },
            modifier = Modifier.fillMaxWidth().semantics { contentDescription = "${kind.label}を探す" },
            placeholder = { Text("${kind.label}の言葉") },
            leadingIcon = { Icon(painterResource(R.drawable.ic_search), contentDescription = null) },
            singleLine = true,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(onSearch = { keyboard?.hide() }),
        )
        val failure = state.failure
        if (failure?.failure == ApiFailure.NOT_CONFIGURED) {
            Text("メディアとブックマークはJottossのサーバーにあります。サーバーを設定すると、ここで読めます。", style = MaterialTheme.typography.bodyMedium)
            Button(onClick = { nav.go(Screen.Settings) }) { Text("サーバーを設定する") }
            return@TabScreen
        }
        if (failure != null) {
            ServerNotice(
                offline = failure.failure == ApiFailure.OFFLINE,
                message = failure.message.orEmpty(),
                detail = "メディアとブックマークはサーバーだけにあるので、通信できるときに読みます。",
                loading = state.loading,
                onRetry = { scope.launch { container.library.retry() } },
            )
        }
        val items = state.items.takeIf { state.kind == kind }
        when {
            items == null -> if (state.loading) StatusText("読み込んでいます…")
            items.isEmpty() ->
                StatusText(if (state.query.isEmpty()) "${kind.label}はまだありません。" else "「${state.query}」を含む${kind.label}はありません。")
            else -> {
                val rows = key(kind, state.query) { rememberLazyListState() }
                LazyColumn(state = rows, modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(Tokens.spacingSm)) {
                    items(items, key = { "${it.kind}/${it.id}" }) { item ->
                        LibraryCard(item) {
                            // The address came from a shared page: only the web is opened, never another app's scheme.
                            val url =
                                item.url?.takeIf {
                                    it.startsWith("https://", ignoreCase = true) ||
                                        it.startsWith("http://", ignoreCase = true)
                                }
                            if (url == null) {
                                openWebPage(context, item.kind.path, notices)
                            } else {
                                try {
                                    context.startActivity(Intent(Intent.ACTION_VIEW, url.toUri()))
                                } catch (_: ActivityNotFoundException) {
                                    notices.show("開けるアプリがありませんでした。")
                                }
                            }
                        }
                    }
                    if (state.nextCursor != null) {
                        item {
                            TextButton(onClick = { scope.launch { container.library.more() } }, enabled = !state.loading) {
                                Text(if (state.loading) "読み込んでいます…" else "もっと読む")
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun LibraryCard(
    item: LibraryItem,
    onClick: () -> Unit,
) = Card(onClick) {
    val container = LocalContext.current.container
    val bytes by produceState<ByteArray?>(null, item.id) { value = container.library.thumbnail(item) }
    Row(horizontalArrangement = Arrangement.spacedBy(Tokens.spacingMd), verticalAlignment = Alignment.CenterVertically) {
        // A bookmark seldom has a picture; without one the title takes the whole width.
        if (item.hasThumbnail) {
            Box(
                modifier =
                    Modifier
                        .size(THUMB)
                        .clip(MaterialTheme.shapes.small)
                        .background(MaterialTheme.colorScheme.surfaceVariant),
            ) {
                bytes?.let {
                    AsyncImage(
                        model = it,
                        contentDescription = null,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier.size(THUMB),
                    )
                }
            }
        }
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(Tokens.spacingXs)) {
            Text(item.title, style = MaterialTheme.typography.bodyMedium, maxLines = 2)
            Text(
                "${item.detail} ・ ${formatTime(item.createdAt)}",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
            )
            if (item.tags.isNotEmpty()) {
                Row(horizontalArrangement = Arrangement.spacedBy(Tokens.spacingSm)) { item.tags.take(3).forEach { StatusChip(it) } }
            }
        }
    }
}
