package app.quik.ui

import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import app.quik.container
import app.quik.shared.localmedia.LocalMediaError
import app.quik.shared.localmedia.validateLocalMedia
import app.quik.shared.model.Destination
import app.quik.shared.model.DestinationConfig
import app.quik.shared.model.Secrets
import kotlinx.coroutines.launch
import java.util.UUID

/** The fields of a save-to-device destination (local-media-destination spec). */
@Composable
fun ColumnScope.LocalMediaDestinationForm(
    id: String?,
    nav: Navigator,
) {
    val container = LocalContext.current.container
    val scope = rememberCoroutineScope()
    var name by remember { mutableStateOf("") }
    var folderName by remember { mutableStateOf("Jottoss") }
    var errors by remember { mutableStateOf(emptyList<LocalMediaError>()) }

    LaunchedEffect(id) {
        if (id == null) return@LaunchedEffect
        val d = container.destinations.get(id) ?: return@LaunchedEffect
        val config = d.config as? DestinationConfig.LocalMedia ?: return@LaunchedEffect
        name = d.name
        folderName = config.folderName
    }

    OutlinedTextField(name, { name = it }, label = { Text("名前") }, modifier = Modifier.fillMaxWidth(), singleLine = true)
    OutlinedTextField(
        folderName,
        { folderName = it },
        label = { Text("フォルダーの名前") },
        supportingText = { Text("画像はPictures、動画はMoviesの下の、この名前のフォルダーに保存します。") },
        modifier = Modifier.fillMaxWidth(),
        singleLine = true,
    )
    Text(
        "保存するのは画像と動画だけです。本文とPDFは保存しません。画像も動画もないメモは、送信の失敗になります。",
        style = MaterialTheme.typography.labelSmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
    Text(
        "Android 10以上で使えます。保存したファイルは、写真のアプリやファイルのアプリから見られます。",
        style = MaterialTheme.typography.labelSmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )

    errors.forEach { ErrorBanner(it.message()) }

    Button(onClick = {
        errors = validateLocalMedia(name, folderName)
        if (errors.isNotEmpty()) return@Button
        val destination =
            Destination(
                id = id ?: UUID.randomUUID().toString(),
                name = name.trim(),
                config = DestinationConfig.LocalMedia(folderName.trim()),
                needsSecretInput = false,
            )
        scope.launch {
            container.destinations.save(destination, Secrets())
            nav.back()
        }
    }) { Text("保存") }
    if (id != null) {
        TextButton(onClick = {
            scope.launch {
                container.destinations.delete(id)
                nav.back()
            }
        }) { Text("この転送先を削除", color = MaterialTheme.colorScheme.error) }
    }
}

private fun LocalMediaError.message(): String =
    when (this) {
        LocalMediaError.BlankName -> "名前を入力してください。"
        LocalMediaError.BlankFolderName -> "フォルダーの名前を入力してください。"
        LocalMediaError.InvalidFolderName -> "フォルダーの名前に「/」「\\」「:」は使えません。「.」で始めることもできません。"
    }
