package app.quik.ui

import android.content.Context
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.core.content.edit
import app.quik.capture.PhotoAccess
import app.quik.capture.RecentImages
import app.quik.capture.saveAndEvaluate
import app.quik.container
import app.quik.shared.model.EntryPoint
import coil3.compose.AsyncImage

private const val RECENT_LIMIT = 12
private const val PREFS = "capture"
private const val KEY_ASKED = "photoPermissionAsked"

/** The first screen of the app: write at once, attach recent images with a tap (capture spec). */
@Composable
fun CaptureScreen(
    onOpenInbox: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    var text by rememberSaveable { mutableStateOf("") }
    val selected = remember { mutableStateListOf<Uri>() }
    val picked = remember { mutableStateListOf<Uri>() }
    var access by remember { mutableStateOf(RecentImages.access(context)) }
    var recent by remember { mutableStateOf(emptyList<Uri>()) }

    val permissionLauncher =
        rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
            access = RecentImages.access(context)
        }
    val pickerLauncher =
        rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(maxItems = 10)) { uris ->
            uris.filterNot { it in picked }.forEach {
                picked += it
                selected += it
            }
        }

    LaunchedEffect(Unit) {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        if (access == PhotoAccess.NONE && !prefs.getBoolean(KEY_ASKED, false)) {
            prefs.edit { putBoolean(KEY_ASKED, true) }
            permissionLauncher.launch(RecentImages.permissions)
        }
    }
    LaunchedEffect(access) { recent = RecentImages.query(context, RECENT_LIMIT) }

    val focus = remember { FocusRequester() }
    val keyboard = LocalSoftwareKeyboardController.current
    LaunchedEffect(Unit) {
        focus.requestFocus()
        keyboard?.show()
    }

    Column(
        modifier = modifier.fillMaxSize().padding(horizontal = Tokens.spacingMd).imePadding(),
        verticalArrangement = Arrangement.spacedBy(Tokens.spacingSm),
    ) {
        InboxEntry(onOpenInbox)
        OutlinedTextField(
            value = text,
            onValueChange = { text = it },
            modifier = Modifier.fillMaxWidth().weight(1f).focusRequester(focus),
            placeholder = { Text("何を残す？") },
            textStyle = MaterialTheme.typography.bodyLarge,
        )
        val images = (picked + recent).distinct()
        if (images.isNotEmpty()) {
            LazyRow(horizontalArrangement = Arrangement.spacedBy(Tokens.spacingSm)) {
                items(images, key = { it.toString() }) { uri ->
                    Thumbnail(uri, isSelected = uri in selected) {
                        if (uri in selected) selected -= uri else selected += uri
                    }
                }
            }
        }
        Row(
            modifier = Modifier.fillMaxWidth().padding(bottom = Tokens.spacingSm),
            horizontalArrangement = Arrangement.spacedBy(Tokens.spacingSm),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (access != PhotoAccess.FULL) {
                OutlinedButton(
                    onClick = { pickerLauncher.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) },
                    modifier = Modifier.heightIn(min = Tokens.minTouch),
                ) { Text("写真を選ぶ") }
            }
            Row(modifier = Modifier.weight(1f), horizontalArrangement = Arrangement.End) {
                Button(
                    onClick = {
                        saveAndEvaluate(context, text, EntryPoint.APP, selected.toList())
                        text = ""
                        selected.clear()
                        picked.clear()
                    },
                    enabled = text.isNotBlank() || selected.isNotEmpty(),
                    modifier = Modifier.heightIn(min = Tokens.minTouch),
                ) { Text("保存") }
            }
        }
    }
}

@Composable
private fun Thumbnail(
    uri: Uri,
    isSelected: Boolean,
    onClick: () -> Unit,
) {
    val shape = MaterialTheme.shapes.medium
    val border =
        if (isSelected) {
            BorderStroke(3.dp, MaterialTheme.colorScheme.primary)
        } else {
            BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant)
        }
    Box(
        modifier =
            Modifier
                .size(Tokens.thumbnail)
                .clip(shape)
                .border(border, shape)
                .clickable(onClick = onClick)
                .semantics {
                    contentDescription = if (isSelected) "添付する画像（選択中）" else "直近の画像"
                    selected = isSelected
                },
    ) {
        AsyncImage(model = uri, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
        if (isSelected) {
            Box(
                modifier =
                    Modifier
                        .align(Alignment.TopEnd)
                        .padding(Tokens.spacingXs)
                        .size(24.dp)
                        .clip(CircleShape)
                        .background(MaterialTheme.colorScheme.primary),
                contentAlignment = Alignment.Center,
            ) {
                Text("✓", color = MaterialTheme.colorScheme.onPrimary, style = MaterialTheme.typography.labelLarge)
            }
        }
    }
}

/** The way from the capture screen to the Inbox, with the memos that need the user. */
@Composable
private fun InboxEntry(onOpenInbox: () -> Unit) {
    val context = LocalContext.current
    val dao = context.container.db.deliveryDao()
    val awaiting by dao.observeCount("AWAITING_CONFIRMATION").collectAsState(initial = 0)
    val failed by dao.observeCount("FAILED").collectAsState(initial = 0)
    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
        TextButton(onClick = onOpenInbox, modifier = Modifier.heightIn(min = Tokens.minTouch)) {
            val counts =
                buildList {
                    if (awaiting > 0) add("確認待ち $awaiting")
                    if (failed > 0) add("失敗 $failed")
                }
            Text(if (counts.isEmpty()) "Inbox" else "Inbox（${counts.joinToString("・")}）")
        }
    }
}
