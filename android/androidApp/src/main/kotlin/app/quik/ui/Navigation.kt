package app.quik.ui

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import androidx.activity.compose.BackHandler
import androidx.annotation.DrawableRes
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsBottomHeight
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.core.net.toUri
import app.quik.R
import app.quik.container
import app.quik.shared.sync.MemoDto
import app.quik.shared.task.Task

/** The screens of the app. */
sealed interface Screen {
    /** The screens of the bottom tabs. Everything else opens on top of one of them. */
    enum class Tab(
        val label: String,
        @param:DrawableRes val icon: Int,
    ) : Screen {
        CAPTURE("記録", R.drawable.ic_write),
        INBOX("メモ", R.drawable.ic_inbox),
        TODAY("今やる", R.drawable.ic_todo),
        LIBRARY("ライブラリ", R.drawable.ic_library),
    }

    data class MemoDetail(
        val id: String,
    ) : Screen

    /** A memo that search found and the device no longer has. */
    data class FoundMemo(
        val memo: MemoDto,
    ) : Screen

    data class TaskDetail(
        val task: Task,
    ) : Screen

    /** Opened from the search field at the top of メモ and 今やる. */
    data object Search : Screen

    data object Settings : Screen

    /** The changes the server refused, opened from the band above the lists and from 設定. */
    data object Unsent : Screen
}

class Navigator(
    start: Screen.Tab = Screen.Tab.CAPTURE,
) {
    val stack = mutableStateListOf<Screen>(start)
    val current: Screen get() = stack.last()

    fun go(screen: Screen) {
        stack += screen
    }

    /** Back from another tab leads to 記録, the first one; back from there leaves the app. */
    fun back() {
        if (stack.size > 1) stack.removeAt(stack.lastIndex)
    }

    fun select(tab: Screen.Tab) = if (tab == Screen.Tab.CAPTURE) reset(tab) else reset(Screen.Tab.CAPTURE, tab)

    /** Replaces the whole stack, for example when a notification opens a memo. */
    fun reset(vararg screens: Screen) {
        stack.clear()
        stack.addAll(screens)
    }

    companion object {
        /** Turning the device keeps the tab; a screen on top of it is closed. */
        val saver =
            Saver<Navigator, String>(
                save = { nav ->
                    nav.stack
                        .filterIsInstance<Screen.Tab>()
                        .last()
                        .name
                },
                // A tab of an older version, such as 探す, opens 記録.
                restore = { name ->
                    Navigator().apply { select(Screen.Tab.entries.firstOrNull { it.name == name } ?: Screen.Tab.CAPTURE) }
                },
            )
    }
}

@Composable
fun rememberNavigator() = rememberSaveable(saver = Navigator.saver) { Navigator() }

@Composable
fun AppRoot(nav: Navigator) {
    val host = remember { SnackbarHostState() }
    val scope = rememberCoroutineScope()
    val notices = remember { Notices(host, scope) }
    // What was typed in a tab is still there after a look at another one.
    val tabs = rememberSaveableStateHolder()
    BackHandler(enabled = nav.stack.size > 1) { nav.back() }
    CompositionLocalProvider(LocalNotices provides notices) {
        Column(
            modifier =
                Modifier
                    .fillMaxSize()
                    .windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal + WindowInsetsSides.Top)),
        ) {
            Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
                when (val screen = nav.current) {
                    is Screen.Tab ->
                        tabs.SaveableStateProvider(screen.name) {
                            when (screen) {
                                Screen.Tab.CAPTURE -> CaptureScreen(nav)
                                Screen.Tab.INBOX -> InboxScreen(nav)
                                Screen.Tab.TODAY -> TodayScreen(nav)
                                Screen.Tab.LIBRARY -> LibraryScreen(nav)
                            }
                        }
                    is Screen.MemoDetail -> MemoDetailScreen(screen.id, nav)
                    is Screen.FoundMemo -> FoundMemoScreen(screen.memo, nav)
                    is Screen.TaskDetail -> TaskDetailScreen(screen.task, nav)
                    // The word and the kind are still there after a look at a result.
                    Screen.Search -> tabs.SaveableStateProvider("SEARCH") { SearchScreen(nav) }
                    Screen.Settings -> SettingsScreen(nav)
                    Screen.Unsent -> UnsentScreen(nav)
                }
                SnackbarHost(host, modifier = Modifier.align(Alignment.BottomCenter))
            }
            val current = nav.current
            if (current is Screen.Tab) {
                TabBar(current, onSelect = nav::select)
            } else {
                Spacer(Modifier.windowInsetsBottomHeight(WindowInsets.safeDrawing))
            }
        }
    }
}

/** The bottom tabs. They stay above the keyboard: the app opens with it raised, and the Inbox must be one tap away. */
@Composable
private fun TabBar(
    current: Screen.Tab,
    onSelect: (Screen.Tab) -> Unit,
) {
    val outbox =
        LocalContext.current.container.db
            .outboxDao()
    val ops by outbox.observeAll().collectAsState(initial = emptyList())
    val failed = ops.count { it.failed }
    HorizontalDivider(thickness = Dp.Hairline, color = MaterialTheme.colorScheme.outlineVariant)
    NavigationBar(windowInsets = WindowInsets.safeDrawing.only(WindowInsetsSides.Bottom), tonalElevation = Tokens.flat) {
        Screen.Tab.entries.forEach { tab ->
            val waiting = if (tab == Screen.Tab.INBOX) failed else 0
            NavigationBarItem(
                selected = tab == current,
                onClick = { if (tab != current) onSelect(tab) },
                icon = {
                    BadgedBox(badge = { if (waiting > 0) FailedBadge(waiting) }) {
                        Icon(painterResource(tab.icon), contentDescription = null)
                    }
                },
                label = { Text(tab.label, style = MaterialTheme.typography.labelSmall) },
                colors =
                    NavigationBarItemDefaults.colors(
                        selectedIconColor = MaterialTheme.colorScheme.primary,
                        selectedTextColor = MaterialTheme.colorScheme.primary,
                        indicatorColor = MaterialTheme.colorScheme.secondaryContainer,
                        unselectedIconColor = MaterialTheme.colorScheme.onSurfaceVariant,
                        unselectedTextColor = MaterialTheme.colorScheme.onSurfaceVariant,
                    ),
            )
        }
    }
}

/** How many changes the server refused: they wait in 送れなかった変更, which the band on メモ opens. */
@Composable
private fun FailedBadge(failed: Int) {
    Badge(
        containerColor = MaterialTheme.colorScheme.primary,
        contentColor = MaterialTheme.colorScheme.onPrimary,
        modifier = Modifier.semantics { contentDescription = "送れなかった変更 ${failed}件" },
    ) { Text("$failed") }
}

/** The frame of a tab: its name, what belongs to it, and the way to 設定, which is not everyday work. */
@Composable
fun TabScreen(
    tab: Screen.Tab,
    nav: Navigator,
    actions: @Composable () -> Unit = {},
    content: @Composable ColumnScope.() -> Unit,
) {
    Column(modifier = Modifier.fillMaxSize()) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(start = Tokens.spacingMd, end = Tokens.spacingXs),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                tab.label,
                style = MaterialTheme.typography.headlineSmall,
                modifier = Modifier.weight(1f).semantics { heading() },
            )
            actions()
            IconButton(onClick = { nav.go(Screen.Settings) }) {
                Icon(painterResource(R.drawable.ic_settings), contentDescription = "設定")
            }
        }
        Column(
            modifier = Modifier.fillMaxSize().padding(horizontal = Tokens.spacingMd),
            verticalArrangement = Arrangement.spacedBy(Tokens.spacingSm),
            content = content,
        )
    }
}

/** Looks like a text field and opens 探す, which searches memos and tasks in every state (docs/android.md, "探す"). */
@Composable
fun SearchField(nav: Navigator) {
    Surface(
        onClick = { nav.go(Screen.Search) },
        shape = MaterialTheme.shapes.medium,
        border = BorderStroke(Dp.Hairline, MaterialTheme.colorScheme.outline),
        color = MaterialTheme.colorScheme.surface,
        modifier = Modifier.fillMaxWidth().heightIn(min = Tokens.minTouch).semantics { contentDescription = "メモとToDoを探す" },
    ) {
        Row(
            modifier = Modifier.padding(horizontal = Tokens.spacingMd, vertical = Tokens.spacingSm),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Tokens.spacingSm),
        ) {
            Icon(painterResource(R.drawable.ic_search), contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
            Text("メモとToDoを探す", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

/** Opens a page of the PWA, for what this app leaves to it: dormant tasks and the weekly review. */
fun openWebPage(
    context: Context,
    path: String,
    notices: Notices,
) {
    val server = context.container.serverSettings.load() ?: return
    try {
        context.startActivity(Intent(Intent.ACTION_VIEW, (server.serverUrl + path).toUri()))
    } catch (_: ActivityNotFoundException) {
        notices.show("ブラウザがないので開けませんでした。")
    }
}

/** A sub screen: a back action, a heading, then content. */
@Composable
fun SubScreen(
    title: String,
    onBack: () -> Unit,
    modifier: Modifier = Modifier,
    actions: @Composable () -> Unit = {},
    content: @Composable ColumnScope.() -> Unit,
) {
    Column(modifier = modifier.fillMaxSize()) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = Tokens.spacingSm),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            TextButton(onClick = onBack, modifier = Modifier.heightIn(min = Tokens.minTouch)) { Text("戻る") }
            Text(
                title,
                style = MaterialTheme.typography.headlineSmall,
                modifier = Modifier.weight(1f).padding(horizontal = Tokens.spacingSm).semantics { heading() },
            )
            actions()
        }
        Column(
            modifier = Modifier.fillMaxSize().padding(horizontal = Tokens.spacingMd),
            verticalArrangement = Arrangement.spacedBy(Tokens.spacingSm),
            content = content,
        )
    }
}
