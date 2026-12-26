package app.quik.widget

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.os.Handler
import android.os.Looper
import androidx.annotation.ColorRes
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.datastore.preferences.core.longPreferencesKey
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.Image
import androidx.glance.ImageProvider
import androidx.glance.LocalSize
import androidx.glance.action.ActionParameters
import androidx.glance.action.actionParametersOf
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetManager
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import androidx.glance.appwidget.SizeMode
import androidx.glance.appwidget.action.ActionCallback
import androidx.glance.appwidget.action.actionRunCallback
import androidx.glance.appwidget.action.actionStartActivity
import androidx.glance.appwidget.cornerRadius
import androidx.glance.appwidget.provideContent
import androidx.glance.appwidget.state.updateAppWidgetState
import androidx.glance.background
import androidx.glance.color.ColorProvider
import androidx.glance.currentState
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.ContentScale
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.padding
import androidx.glance.layout.size
import androidx.glance.layout.width
import androidx.glance.semantics.contentDescription
import androidx.glance.semantics.semantics
import androidx.glance.state.PreferencesGlanceStateDefinition
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextStyle
import androidx.glance.unit.ColorProvider
import app.quik.R
import app.quik.capture.QuickInputActivity
import app.quik.capture.QuickTaskActivity
import app.quik.capture.RecentImages
import app.quik.capture.message
import app.quik.capture.sendAndWait
import app.quik.capture.tell
import app.quik.container
import app.quik.shared.model.EntryPoint
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private const val THUMBNAILS = 4
private const val THUMB_PX = 192
private val THUMB_SIZE = 56.dp
private val BUTTON_WIDTH = 64.dp
private val GAP = 8.dp
private val PADDING = 8.dp
private val uriKey = ActionParameters.Key<String>("uri")
private val refreshKey = longPreferencesKey("refresh")

/** Home screen widget: a button for a memo, one for a ToDo, and the newest images (docs/android.md, "記録の入口"). */
class QuikWidget : GlanceAppWidget() {
    override val stateDefinition = PreferencesGlanceStateDefinition

    // Exact: LocalSize is the widget's real size, so the row shows only the thumbnails that fit.
    override val sizeMode: SizeMode = SizeMode.Exact

    override suspend fun provideGlance(
        context: Context,
        id: GlanceId,
    ) {
        provideContent {
            // The refresh worker bumps this value; a new value reloads the thumbnails.
            val version = currentState(refreshKey) ?: 0L
            var images by remember { mutableStateOf(emptyList<Pair<Uri, Bitmap>>()) }
            LaunchedEffect(version) { images = loadImages(context) }
            Content(context, images)
        }
    }

    private suspend fun loadImages(context: Context): List<Pair<Uri, Bitmap>> =
        withContext(Dispatchers.IO) {
            RecentImages.query(context, THUMBNAILS).mapNotNull { uri ->
                RecentImages.thumbnail(context, uri, THUMB_PX)?.let { uri to it }
            }
        }
}

@Composable
private fun Content(
    context: Context,
    images: List<Pair<Uri, Bitmap>>,
) {
    val width = LocalSize.current.width
    val fitting = ((width - PADDING * 2 - BUTTON_WIDTH * 2 - GAP) / (THUMB_SIZE + GAP)).toInt().coerceIn(0, THUMBNAILS)
    Row(
        modifier =
            GlanceModifier
                .fillMaxSize()
                .background(R.color.widget_surface)
                .cornerRadius(8.dp)
                .padding(PADDING),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        WidgetButton(
            label = "書く",
            spoken = "メモを書く",
            background = R.color.widget_primary,
            text = ColorProvider(day = Color(0xFFFFFFFF), night = Color(0xFF14201A)),
            intent = QuickInputActivity.intent(context, EntryPoint.WIDGET),
        )
        Spacer(GlanceModifier.width(GAP))
        WidgetButton(
            label = "ToDo",
            spoken = "ToDoを入れる",
            background = R.color.widget_accent,
            text = ColorProvider(day = Color(0xFF2B2A27), night = Color(0xFFEBE7DF)),
            intent = QuickTaskActivity.intent(context, EntryPoint.WIDGET),
        )
        images.take(fitting).forEach { (uri, bitmap) ->
            Spacer(GlanceModifier.width(GAP))
            Image(
                provider = ImageProvider(bitmap),
                contentDescription = "直近の画像を保存",
                contentScale = ContentScale.Crop,
                modifier =
                    GlanceModifier
                        .size(THUMB_SIZE)
                        .cornerRadius(8.dp)
                        .clickable(actionRunCallback<CaptureImageAction>(actionParametersOf(uriKey to uri.toString()))),
            )
        }
    }
}

/** The memo button has the main colour; the other one is quieter, as on the capture screen. */
@Composable
private fun WidgetButton(
    label: String,
    spoken: String,
    @ColorRes background: Int,
    text: ColorProvider,
    intent: Intent,
) {
    Box(
        modifier =
            GlanceModifier
                .size(width = BUTTON_WIDTH, height = THUMB_SIZE)
                .background(background)
                .cornerRadius(8.dp)
                .clickable(actionStartActivity(intent))
                .semantics { contentDescription = spoken },
        contentAlignment = Alignment.Center,
    ) {
        Text(label, style = TextStyle(color = text, fontSize = 14.sp, fontWeight = FontWeight.Medium))
    }
}

/** Tapping a thumbnail saves that image as a memo in one step. */
class CaptureImageAction : ActionCallback {
    override suspend fun onAction(
        context: Context,
        glanceId: GlanceId,
        parameters: ActionParameters,
    ) {
        val uri = parameters[uriKey]?.let(Uri::parse) ?: return
        val app = context.applicationContext
        val stored = withContext(Dispatchers.IO) { runCatching { app.container.attachments.copy(uri) }.getOrNull() } ?: return
        val id = app.container.memos.capture("", EntryPoint.WIDGET, sourceApp = null, files = listOf(stored), sendNow = false)
        // The widget's work ends here; the send and what it tells outlive it.
        app.container.scope.launch {
            val standing = app.container.sendAndWait(listOf(id))
            Handler(Looper.getMainLooper()).post { tell(app, standing.message("メモ"), standing) }
        }
    }
}

class QuikWidgetReceiver : GlanceAppWidgetReceiver() {
    override val glanceAppWidget: GlanceAppWidget = QuikWidget()

    override fun onEnabled(context: Context) {
        super.onEnabled(context)
        WidgetRefresh.watchImages(context)
    }
}

/** Keeps the widget's thumbnails current. */
object WidgetRefresh {
    /** Bumps every widget's refresh value so it reloads its thumbnails. */
    suspend fun update(context: Context) {
        val manager = GlanceAppWidgetManager(context)
        manager.getGlanceIds(QuikWidget::class.java).forEach { id ->
            updateAppWidgetState(context, id) { prefs -> prefs[refreshKey] = System.currentTimeMillis() }
            QuikWidget().update(context, id)
        }
    }

    fun refreshNow(context: Context) {
        WidgetRefreshWorker.enqueueNow(context)
        watchImages(context)
    }

    fun watchImages(context: Context) = WidgetRefreshWorker.watch(context)
}
