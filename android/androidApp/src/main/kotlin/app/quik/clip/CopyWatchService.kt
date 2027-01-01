package app.quik.clip

import android.accessibilityservice.AccessibilityService
import android.app.KeyguardManager
import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Intent
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import android.widget.TextView
import app.quik.R
import app.quik.capture.message
import app.quik.capture.sendAndWait
import app.quik.container
import app.quik.shared.clip.ClipInfo
import app.quik.shared.clip.ClipWatch
import app.quik.shared.clip.readsLikeCopy
import app.quik.shared.data.Standing
import app.quik.shared.model.EntryPoint
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Sends the URLs the user copies in other apps to Jottoss as memos (docs/android.md, "コピーしたURLを送る"). It runs
 * only while the user has turned it on in the system's accessibility settings.
 *
 * Noticing a copy. Android tells no background app that the clipboard changed, so three signs are used:
 * - The system's copy panel (Android 13 and later): a SystemUI window whose views have ids starting with
 *   `com.android.systemui:id/clipboard_`. A further copy while it is shown changes its announcement view.
 * - Where the phone lets a background app see when the clip was copied, any tap or window change is a reason to look
 *   at that time. Nothing else happens unless it is new.
 * - On a phone that has shown no copy panel, a tapped label or a toast that reads like a copy.
 *
 * Reading. Only the focused app may read the clipboard. A 1x1 px accessibility overlay takes the focus for a moment,
 * reads, and goes away; the keyboard of the app in front stays open.
 */
class CopyWatchService : AccessibilityService() {
    private val handler = Handler(Looper.getMainLooper())
    private var watch = ClipWatch(since = Long.MAX_VALUE)
    private var baseEventTypes = 0
    private var panelWindowId = NO_WINDOW
    private var panelSeen = false
    private var reader: View? = null
    private var readerAddedAt = -MIN_READ_INTERVAL_MS
    private var notice: View? = null

    /** When the clip the waiting read is for was copied, if its time was seen and admitted from the background. */
    private var admittedTimestamp: Long? = null

    /** The read that waits is a second try, after the reader got no focus. */
    private var retried = false

    /** This phone hides the clip's time from a background app, so only a strong sign is worth a look. */
    private var backgroundBlind = false
    private var lookedBlindAt = 0L

    override fun onServiceConnected() {
        super.onServiceConnected()
        watch = ClipWatch(since = System.currentTimeMillis())
        baseEventTypes = serviceInfo?.eventTypes ?: 0
        instance = this
        state.value = true
    }

    override fun onInterrupt() = Unit

    override fun onUnbind(intent: Intent?): Boolean {
        disconnected()
        return super.onUnbind(intent)
    }

    override fun onDestroy() {
        disconnected()
        handler.removeCallbacksAndMessages(null)
        removeReader()
        removeNotice.run()
        super.onDestroy()
    }

    private fun disconnected() {
        if (instance !== this) return
        instance = null
        state.value = false
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event == null) return
        try {
            val fromSystemUi = event.packageName?.toString() == SYSTEM_UI
            when (event.eventType) {
                AccessibilityEvent.TYPE_WINDOWS_CHANGED -> onWindowsChanged(event)
                AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED -> if (fromSystemUi) onPanelChanged(event)
                AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED ->
                    if (fromSystemUi) lookForPanel(event.windowId) else look(wordsSayCopy(event))
                AccessibilityEvent.TYPE_VIEW_CLICKED -> look(wordsSayCopy(event))
                AccessibilityEvent.TYPE_NOTIFICATION_STATE_CHANGED ->
                    look(event.className == "android.widget.Toast" && wordsSayCopy(event))
                else -> Unit
            }
        } catch (e: RuntimeException) {
            Log.w(TAG, "An accessibility event was not handled", e)
        }
    }

    private fun wordsSayCopy(event: AccessibilityEvent): Boolean =
        !panelSeen && readsLikeCopy("${event.contentDescription ?: ""} ${event.text.joinToString(" ")}")

    // --- The copy panel ---

    private fun onWindowsChanged(event: AccessibilityEvent) {
        // The kind of change has a name from Android 9; the panel exists from Android 13.
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return
        val changes = event.windowChanges
        if (changes and AccessibilityEvent.WINDOWS_CHANGE_REMOVED != 0) {
            if (panelWindowId != NO_WINDOW && event.windowId == panelWindowId) onPanelGone()
        } else if (changes and AccessibilityEvent.WINDOWS_CHANGE_ADDED != 0) {
            // A second way to see the panel, in case its own window state change does not come.
            val added = windows.firstOrNull { it.id == event.windowId }
            if (added?.type == AccessibilityWindowInfo.TYPE_SYSTEM) lookForPanel(event.windowId)
        }
    }

    /** A new window may not show its views yet, so it is looked at again a little later. */
    private fun lookForPanel(
        windowId: Int,
        attempt: Int = 0,
    ) {
        if (windowId == NO_WINDOW || windowId == panelWindowId) return
        if (isCopyPanel(windowId)) {
            panelSeen = true
            panelWindowId = windowId
            watchContent(true)
            handler.removeCallbacks(panelTimeout)
            handler.postDelayed(panelTimeout, PANEL_WATCH_MS)
            look(strong = true)
        } else if (attempt < PANEL_LOOK_DELAYS_MS.size) {
            handler.postDelayed({ lookForPanel(windowId, attempt + 1) }, PANEL_LOOK_DELAYS_MS[attempt])
        }
    }

    /** A further copy while the panel is shown is announced in its live region. */
    private fun onPanelChanged(event: AccessibilityEvent) {
        if (event.windowId != panelWindowId) return
        if (event.contentChangeTypes and AccessibilityEvent.CONTENT_CHANGE_TYPE_CONTENT_DESCRIPTION == 0) return
        if (event.source?.viewIdResourceName != ANNOUNCEMENT_ID) return
        look(strong = true)
    }

    private fun onPanelGone() {
        panelWindowId = NO_WINDOW
        handler.removeCallbacks(panelTimeout)
        watchContent(false)
    }

    /** The panel stays for as long as it is used: the watch ends only when it is really gone. */
    private val panelTimeout =
        object : Runnable {
            override fun run() {
                val shown = runCatching { windows.any { it.id == panelWindowId } }.getOrDefault(false)
                if (shown) handler.postDelayed(this, PANEL_WATCH_MS) else onPanelGone()
            }
        }

    /** Content changes come from every app and are many, so they are asked for only while the panel is shown. */
    private fun watchContent(on: Boolean) {
        val info = serviceInfo ?: return
        val wanted = if (on) baseEventTypes or AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED else baseEventTypes
        if (info.eventTypes != wanted) {
            info.eventTypes = wanted
            serviceInfo = info
        }
    }

    private fun isCopyPanel(windowId: Int): Boolean {
        val root = runCatching { windows.firstOrNull { it.id == windowId }?.root }.getOrNull() ?: return false
        if (root.packageName?.toString() != SYSTEM_UI) return false
        val queue = ArrayDeque<AccessibilityNodeInfo>()
        queue.add(root)
        var seen = 0
        while (queue.isNotEmpty() && seen < MAX_PANEL_NODES) {
            val node = queue.removeFirst()
            seen++
            if (node.viewIdResourceName?.startsWith(CLIPBOARD_ID_PREFIX) == true) return true
            for (i in 0 until node.childCount) node.getChild(i)?.let(queue::add)
        }
        return false
    }

    // --- Reading ---

    /**
     * Looks whether there is a new copy. Where the phone shows a background app when the clip was copied, that time
     * decides, and [strong] does not matter. Elsewhere only a [strong] sign is worth taking the focus for.
     */
    private fun look(strong: Boolean) {
        val seen = if (backgroundBlind) null else runCatching { clipboard()?.primaryClipDescription?.info() }.getOrNull()
        if (seen != null) {
            if (!watch.admits(seen)) return
            admittedTimestamp = seen.timestamp
        } else if (!strong) {
            return
        } else if (!backgroundBlind && lookedBlindAt == 0L) {
            lookedBlindAt = System.currentTimeMillis()
        }
        handler.removeCallbacks(readThroughOverlay)
        // The focus is taken at most once per MIN_READ_INTERVAL_MS; a sign inside it waits.
        val sinceLast = SystemClock.elapsedRealtime() - readerAddedAt
        handler.postDelayed(readThroughOverlay, (MIN_READ_INTERVAL_MS - sinceLast).coerceAtLeast(READ_DELAY_MS))
    }

    private val readThroughOverlay: Runnable =
        Runnable {
            if (reader != null) return@Runnable
            // A URL copied inside Jottoss is one the user already has here.
            val skip =
                getSystemService(KeyguardManager::class.java)?.isDeviceLocked == true ||
                    rootInActiveWindow?.packageName?.toString() == packageName
            if (skip) {
                forgetLook()
                return@Runnable
            }
            val view =
                object : View(this) {
                    override fun onWindowFocusChanged(hasWindowFocus: Boolean) {
                        super.onWindowFocusChanged(hasWindowFocus)
                        if (hasWindowFocus) handler.post(::readAndRemove)
                    }
                }
            val params =
                WindowManager
                    .LayoutParams(
                        1,
                        1,
                        WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
                        // ALT_FOCUSABLE_IM: the keyboard of the app in front stays where it is.
                        WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
                            WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
                            WindowManager.LayoutParams.FLAG_ALT_FOCUSABLE_IM or
                            WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
                        PixelFormat.TRANSLUCENT,
                    ).apply {
                        gravity = Gravity.TOP or Gravity.START
                        softInputMode = WindowManager.LayoutParams.SOFT_INPUT_STATE_UNCHANGED
                        title = "JottossCopyReader"
                    }
            try {
                getSystemService(WindowManager::class.java).addView(view, params)
                reader = view
                readerAddedAt = SystemClock.elapsedRealtime()
                handler.postDelayed(focusTimeout, FOCUS_TIMEOUT_MS)
            } catch (e: RuntimeException) {
                Log.w(TAG, "The clipboard reader was not added; the copy waits for the next sign", e)
                forgetLook()
                watch.readAgain()
            }
        }

    private val focusTimeout: Runnable =
        Runnable {
            if (reader == null) return@Runnable
            forgetLook()
            removeReader()
            // The copy is not marked as read, and one more try is made: a system window may have held the focus.
            watch.readAgain()
            if (retried) {
                Log.w(TAG, "The clipboard reader got no focus twice; the copy waits for the next sign")
            } else {
                retried = true
                handler.postDelayed(readThroughOverlay, MIN_READ_INTERVAL_MS)
            }
        }

    private fun readAndRemove() {
        handler.removeCallbacks(focusTimeout)
        retried = false
        val admitted = admittedTimestamp
        val lookedAt = lookedBlindAt
        forgetLook()
        try {
            val clipboard = clipboard() ?: return
            // The description is read first: it tells a copy that must not be read, and reading it shows no notice.
            val info = clipboard.primaryClipDescription?.info() ?: return
            // The clip was there when the background look saw none: this phone hides it from the background.
            if (lookedAt != 0L && info.timestamp in 1 until lookedAt) backgroundBlind = true
            if ((admitted == null || info.timestamp != admitted) && !watch.admits(info)) return
            val clip = clipboard.primaryClip ?: return
            val urls = watch.urlsToSend(clip.text(), System.currentTimeMillis())
            Log.i(TAG, "A copy was read in ${SystemClock.elapsedRealtime() - readerAddedAt} ms; ${urls.size} URL(s) to send")
            if (urls.isNotEmpty()) send(urls)
        } catch (e: RuntimeException) {
            Log.w(TAG, "The clipboard was not read", e)
        } finally {
            removeReader()
        }
    }

    private fun forgetLook() {
        admittedTimestamp = null
        lookedBlindAt = 0L
    }

    private fun removeReader() {
        val view = reader ?: return
        reader = null
        runCatching { getSystemService(WindowManager::class.java)?.removeViewImmediate(view) }
    }

    private fun clipboard(): ClipboardManager? = getSystemService(ClipboardManager::class.java)

    /** Each URL becomes a memo of its own, as a URL shared from the share screen does; the server files it from there. */
    private fun send(urls: List<String>) {
        val app = applicationContext
        app.container.scope.launch {
            val ids = urls.map { app.container.memos.capture(it, EntryPoint.SHARE, SOURCE_APP, emptyList(), sendNow = false) }
            val standing = app.container.sendAndWait(ids)
            withContext(Dispatchers.Main) { instance?.showNotice(standing.message("コピーしたURL"), standing == Standing.SENT) }
        }
    }

    /**
     * Says how a send went, in a strip over the app in front. A toast would not do: Android drops the toasts of an app
     * in the background whose notifications are off, and Jottoss asks for none.
     */
    private fun showNotice(
        message: String,
        short: Boolean,
    ) {
        handler.removeCallbacks(removeNotice)
        removeNotice.run()
        val density = resources.displayMetrics.density
        val view =
            TextView(this).apply {
                text = message
                textSize = NOTICE_TEXT_SP
                setTextColor(getColor(R.color.notice_text))
                val pad = (NOTICE_PADDING_DP * density).toInt()
                setPadding(pad, pad, pad, pad)
                background =
                    GradientDrawable().apply {
                        cornerRadius = NOTICE_CORNER_DP * density
                        setColor(getColor(R.color.notice_surface))
                    }
            }
        val params =
            WindowManager
                .LayoutParams(
                    WindowManager.LayoutParams.WRAP_CONTENT,
                    WindowManager.LayoutParams.WRAP_CONTENT,
                    WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
                    WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE,
                    PixelFormat.TRANSLUCENT,
                ).apply {
                    // At the top: the bottom holds the keyboard and the system's own notice of the read.
                    gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
                    y = (NOTICE_TOP_DP * density).toInt()
                    title = "JottossCopyNotice"
                }
        try {
            getSystemService(WindowManager::class.java).addView(view, params)
            notice = view
            handler.postDelayed(removeNotice, if (short) NOTICE_SHORT_MS else NOTICE_LONG_MS)
        } catch (e: RuntimeException) {
            Log.w(TAG, "The notice was not shown", e)
        }
    }

    private val removeNotice =
        Runnable {
            val view = notice ?: return@Runnable
            notice = null
            runCatching { getSystemService(WindowManager::class.java)?.removeViewImmediate(view) }
        }

    companion object {
        private const val TAG = "CopyWatch"

        /** What the memo's source says; the share screen puts the sharing app's package there. */
        const val SOURCE_APP = "clipboard"
        private const val SYSTEM_UI = "com.android.systemui"
        private const val CLIPBOARD_ID_PREFIX = "com.android.systemui:id/clipboard_"
        private const val ANNOUNCEMENT_ID = "com.android.systemui:id/clipboard_announcement_live_region"

        /** `ClipDescription.EXTRA_IS_SENSITIVE`, which has a name only from API 33. */
        private const val EXTRA_IS_SENSITIVE = "android.content.extra.IS_SENSITIVE"
        private const val NO_WINDOW = -1
        private const val MAX_PANEL_NODES = 60
        private val PANEL_LOOK_DELAYS_MS = longArrayOf(100L, 250L)
        private const val PANEL_WATCH_MS = 15_000L
        private const val FOCUS_TIMEOUT_MS = 400L
        private const val MIN_READ_INTERVAL_MS = 1_000L

        /** Some apps write the clipboard a little after the tap that copies. */
        private const val READ_DELAY_MS = 200L
        private const val NOTICE_SHORT_MS = 2_000L
        private const val NOTICE_LONG_MS = 3_500L
        private const val NOTICE_TEXT_SP = 14f
        private const val NOTICE_PADDING_DP = 12
        private const val NOTICE_CORNER_DP = 8
        private const val NOTICE_TOP_DP = 48

        private var instance: CopyWatchService? = null
        private val state = MutableStateFlow(false)

        /** Whether the user has the watch turned on; it is on exactly while the system keeps this service connected. */
        val running: StateFlow<Boolean> = state

        /** Turns the watch off, as switching it off in the system's accessibility settings does. */
        fun turnOff() {
            instance?.disableSelf()
        }

        private fun ClipDescription.info(): ClipInfo =
            ClipInfo(
                timestamp = timestamp,
                hasText = hasMimeType("text/*"),
                sensitive = extras?.getBoolean(EXTRA_IS_SENSITIVE) == true,
            )

        /** The text of every item. A link copied as a URI counts; a file or an image does not. */
        private fun ClipData.text(): String =
            (0 until itemCount).joinToString("\n") { index ->
                val item = getItemAt(index)
                item.text?.toString() ?: item.uri
                    ?.takeIf { it.scheme == "http" || it.scheme == "https" }
                    ?.toString()
                    .orEmpty()
            }
    }
}
