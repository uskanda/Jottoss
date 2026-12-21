package app.quik.ui

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import androidx.activity.compose.BackHandler
import androidx.annotation.DrawableRes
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
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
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
        INBOX("Inbox", R.drawable.ic_inbox),
        TODAY("今やる", R.drawable.ic_todo),
        SEARCH("探す", R.drawable.ic_search),
    }

    data class MemoDetail(
        val id: String,
        val chooseDestination: Boolean = false,
    ) : Screen

    /** A memo that search found and the device no longer has. */
    data class FoundMemo(
        val memo: MemoDto,
    ) : Screen

    data class TaskDetail(
        val task: Task,
    ) : Screen

    data object Archive : Screen

    data object Settings : Screen

    data object SyncSettings : Screen

    data object XSettings : Screen

    data object Destinations : Screen

    data class DestinationEdit(
        val id: String?,
    ) : Screen

    data object Rules : Screen

    data class RuleEdit(
        val id: String?,
    ) : Screen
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
                restore = { name -> Navigator().apply { select(Screen.Tab.valueOf(name)) } },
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
                                Screen.Tab.SEARCH -> SearchScreen(nav)
                            }
                        }
                    is Screen.MemoDetail -> MemoDetailScreen(screen.id, nav, chooseDestination = screen.chooseDestination)
                    is Screen.FoundMemo -> FoundMemoScreen(screen.memo, nav)
                    is Screen.TaskDetail -> TaskDetailScreen(screen.task, nav)
                    Screen.Archive -> ArchiveScreen(nav)
                    Screen.Settings -> SettingsScreen(nav)
                    Screen.SyncSettings -> SyncSettingsScreen(nav)
                    Screen.XSettings -> XSettingsScreen(nav)
                    Screen.Destinations -> DestinationsScreen(nav)
                    is Screen.DestinationEdit -> DestinationEditScreen(screen.id, nav)
                    Screen.Rules -> RulesScreen(nav)
                    is Screen.RuleEdit -> RuleEditScreen(screen.id, nav)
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
    val dao =
        LocalContext.current.container.db
            .deliveryDao()
    val awaiting by dao.observeCount("AWAITING_CONFIRMATION").collectAsState(initial = 0)
    val failed by dao.observeCount("FAILED").collectAsState(initial = 0)
    HorizontalDivider(thickness = Dp.Hairline, color = MaterialTheme.colorScheme.outlineVariant)
    NavigationBar(windowInsets = WindowInsets.safeDrawing.only(WindowInsetsSides.Bottom), tonalElevation = Tokens.flat) {
        Screen.Tab.entries.forEach { tab ->
            val waiting = if (tab == Screen.Tab.INBOX) awaiting + failed else 0
            NavigationBarItem(
                selected = tab == current,
                onClick = { if (tab != current) onSelect(tab) },
                icon = {
                    BadgedBox(badge = { if (waiting > 0) WaitingBadge(awaiting, failed) }) {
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

/** How many memos in the Inbox wait for the user. The count is in a quiet colour: it informs, it does not urge. */
@Composable
private fun WaitingBadge(
    awaiting: Int,
    failed: Int,
) {
    val spoken = listOfNotNull("確認待ち ${awaiting}件".takeIf { awaiting > 0 }, "失敗 ${failed}件".takeIf { failed > 0 }).joinToString("、")
    Badge(
        containerColor = MaterialTheme.colorScheme.primary,
        contentColor = MaterialTheme.colorScheme.onPrimary,
        modifier = Modifier.semantics { contentDescription = spoken },
    ) { Text("${awaiting + failed}") }
}

/** The frame of a tab: its name, what belongs to it, and the menu for everything that is not everyday work. */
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
            AppMenu(nav)
        }
        Column(
            modifier = Modifier.fillMaxSize().padding(horizontal = Tokens.spacingMd),
            verticalArrangement = Arrangement.spacedBy(Tokens.spacingSm),
            content = content,
        )
    }
}

@Composable
private fun AppMenu(nav: Navigator) {
    var open by remember { mutableStateOf(false) }
    Box {
        IconButton(onClick = { open = true }) { Icon(painterResource(R.drawable.ic_menu), contentDescription = "メニュー") }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            listOf(
                "ルール" to Screen.Rules,
                "転送先" to Screen.Destinations,
                "同期" to Screen.SyncSettings,
                "Xの取り込み" to Screen.XSettings,
                "設定" to Screen.Settings,
            ).forEach { (label, screen) ->
                DropdownMenuItem(text = { Text(label, style = MaterialTheme.typography.bodyMedium) }, onClick = {
                    open = false
                    nav.go(screen)
                })
            }
        }
    }
}

/** Opens a page of the PWA, for what this app leaves to it: dormant tasks and the weekly review. */
fun openWebPage(
    context: Context,
    path: String,
    notices: Notices,
) {
    val server = context.container.syncSettings.load() ?: return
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
