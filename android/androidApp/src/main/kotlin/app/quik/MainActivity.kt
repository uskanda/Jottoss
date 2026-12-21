package app.quik

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material3.Surface
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Modifier
import app.quik.ui.AppRoot
import app.quik.ui.Navigator
import app.quik.ui.QuikTheme
import app.quik.ui.Screen
import app.quik.ui.rememberNavigator
import app.quik.widget.WidgetRefresh
import app.quik.work.SyncWork

class MainActivity : ComponentActivity() {
    private var nav: Navigator? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        setContent {
            QuikTheme {
                Surface(modifier = Modifier.fillMaxSize()) {
                    val navigator = rememberNavigator()
                    LaunchedEffect(navigator) {
                        nav = navigator
                        if (savedInstanceState == null) open(intent)
                    }
                    AppRoot(nav = navigator, modifier = Modifier.windowInsetsPadding(WindowInsets.safeDrawing))
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        open(intent)
    }

    /** A notification opens a memo, optionally with the destination chooser. */
    private fun open(intent: Intent) {
        val memoId = intent.getStringExtra(EXTRA_MEMO) ?: return
        val choose = intent.getBooleanExtra(EXTRA_CHOOSE_DESTINATION, false)
        nav?.reset(Screen.Capture, Screen.Inbox, Screen.MemoDetail(memoId, choose))
        intent.removeExtra(EXTRA_MEMO)
    }

    companion object {
        const val EXTRA_MEMO = "memo"
        const val EXTRA_CHOOSE_DESTINATION = "chooseDestination"
    }

    override fun onResume() {
        super.onResume()
        WidgetRefresh.refreshNow(this)
        SyncWork.requestNow(this)
    }
}
