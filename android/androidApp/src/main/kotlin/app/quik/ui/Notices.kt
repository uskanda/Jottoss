package app.quik.ui

import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.runtime.staticCompositionLocalOf
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/** Short messages at the bottom of the app that stay when the screen that caused them is left. */
class Notices(
    private val host: SnackbarHostState,
    private val scope: CoroutineScope,
) {
    /** Shows [message] in place of the one before it. [action] is the label of a button that runs [onAction]. */
    fun show(
        message: String,
        action: String? = null,
        onAction: () -> Unit = {},
    ) {
        host.currentSnackbarData?.dismiss()
        scope.launch {
            if (host.showSnackbar(message, action, duration = SnackbarDuration.Long) == SnackbarResult.ActionPerformed) onAction()
        }
    }
}

val LocalNotices = staticCompositionLocalOf<Notices> { error("AppRoot provides the notices") }
