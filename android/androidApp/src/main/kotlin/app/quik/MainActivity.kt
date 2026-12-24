package app.quik

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Surface
import androidx.compose.ui.Modifier
import app.quik.ui.AppRoot
import app.quik.ui.QuikTheme
import app.quik.ui.rememberNavigator
import app.quik.widget.WidgetRefresh

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        setContent {
            QuikTheme {
                Surface(modifier = Modifier.fillMaxSize()) {
                    AppRoot(rememberNavigator())
                }
            }
        }
    }

    override fun onResume() {
        super.onResume()
        WidgetRefresh.refreshNow(this)
    }
}
