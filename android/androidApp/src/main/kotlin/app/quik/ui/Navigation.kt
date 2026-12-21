package app.quik.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics

/** The screens of the app. */
sealed interface Screen {
    data object Capture : Screen

    data object Inbox : Screen

    data class MemoDetail(
        val id: String,
        val chooseDestination: Boolean = false,
    ) : Screen

    data object Archive : Screen

    data object Settings : Screen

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
    start: Screen,
) {
    val stack = mutableStateListOf(start)
    val current: Screen get() = stack.last()

    fun go(screen: Screen) {
        stack += screen
    }

    fun back() {
        if (stack.size > 1) stack.removeAt(stack.lastIndex)
    }

    /** Replaces the whole stack, for example when a notification opens a memo. */
    fun reset(vararg screens: Screen) {
        stack.clear()
        stack.addAll(screens)
    }
}

@Composable
fun rememberNavigator(start: Screen = Screen.Capture) = remember { Navigator(start) }

@Composable
fun AppRoot(
    nav: Navigator,
    modifier: Modifier = Modifier,
) {
    BackHandler(enabled = nav.stack.size > 1) { nav.back() }
    when (val screen = nav.current) {
        Screen.Capture -> CaptureScreen(onOpenInbox = { nav.go(Screen.Inbox) }, modifier = modifier)
        Screen.Inbox -> InboxScreen(nav, modifier)
        is Screen.MemoDetail -> MemoDetailScreen(screen.id, nav, modifier, screen.chooseDestination)
        Screen.Archive -> ArchiveScreen(nav, modifier)
        Screen.Settings -> SettingsScreen(nav, modifier)
        Screen.Destinations -> DestinationsScreen(nav, modifier)
        is Screen.DestinationEdit -> DestinationEditScreen(screen.id, nav, modifier)
        Screen.Rules -> RulesScreen(nav, modifier)
        is Screen.RuleEdit -> RuleEditScreen(screen.id, nav, modifier)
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
