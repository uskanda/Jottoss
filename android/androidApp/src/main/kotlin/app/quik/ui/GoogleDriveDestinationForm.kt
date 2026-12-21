package app.quik.ui

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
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
import app.quik.drive.GrantState
import app.quik.shared.googledrive.GoogleDriveError
import app.quik.shared.googledrive.validateGoogleDrive
import app.quik.shared.model.Destination
import app.quik.shared.model.DestinationConfig
import app.quik.shared.model.Secrets
import kotlinx.coroutines.launch
import java.util.UUID

/** The fields of a Google Drive destination and the Google grant (google-drive-destination spec). */
@Composable
fun ColumnScope.GoogleDriveDestinationForm(
    id: String?,
    nav: Navigator,
) {
    val container = LocalContext.current.container
    val scope = rememberCoroutineScope()
    var name by remember { mutableStateOf("") }
    var folderName by remember { mutableStateOf("Jottoss") }
    var errors by remember { mutableStateOf(emptyList<GoogleDriveError>()) }
    var grant by remember { mutableStateOf<GrantState?>(null) }
    var asking by remember { mutableStateOf(false) }

    val consent =
        rememberLauncherForActivityResult(ActivityResultContracts.StartIntentSenderForResult()) { result ->
            grant = container.googleAuthorization.finish(result.data)
        }

    LaunchedEffect(id) {
        if (id == null) return@LaunchedEffect
        val d = container.destinations.get(id) ?: return@LaunchedEffect
        val config = d.config as? DestinationConfig.GoogleDrive ?: return@LaunchedEffect
        name = d.name
        folderName = config.folderName
    }

    OutlinedTextField(name, { name = it }, label = { Text("名前") }, modifier = Modifier.fillMaxWidth(), singleLine = true)
    OutlinedTextField(
        folderName,
        { folderName = it },
        label = { Text("フォルダーの名前") },
        supportingText = { Text("この名前のフォルダーをJottossがDriveに作り、その中に置きます。Jottossが作ったファイルだけを扱います。") },
        modifier = Modifier.fillMaxWidth(),
        singleLine = true,
    )
    Text(
        "本文はMarkdownのファイルに、添付は元のファイルのまま置きます。添付は1ファイル25MBまでです。",
        style = MaterialTheme.typography.labelSmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )

    Text("Googleの許可", style = MaterialTheme.typography.labelLarge)
    OutlinedButton(
        enabled = !asking,
        onClick = {
            asking = true
            scope.launch {
                val state = container.googleAuthorization.grant()
                asking = false
                grant = state
                if (state is GrantState.NeedsConsent) {
                    consent.launch(IntentSenderRequest.Builder(state.intent.intentSender).build())
                }
            }
        },
    ) { Text(if (asking) "確かめています…" else "Googleで許可する") }
    when (val state = grant) {
        GrantState.Granted -> Text("許可済みです。", style = MaterialTheme.typography.bodyMedium)
        is GrantState.Failed ->
            ErrorBanner("Googleの許可を得られませんでした。Google Cloudにこのアプリの登録が要ります（${state.message}）。")
        is GrantState.NeedsConsent, null ->
            Text(
                "許可するまで、この転送先への送信は失敗になります。",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
    }

    errors.forEach { ErrorBanner(it.message()) }

    Button(onClick = {
        errors = validateGoogleDrive(name, folderName)
        if (errors.isNotEmpty()) return@Button
        val destination =
            Destination(
                id = id ?: UUID.randomUUID().toString(),
                name = name.trim(),
                config = DestinationConfig.GoogleDrive(folderName.trim()),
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

private fun GoogleDriveError.message(): String =
    when (this) {
        GoogleDriveError.BlankName -> "名前を入力してください。"
        GoogleDriveError.BlankFolderName -> "フォルダーの名前を入力してください。"
    }
