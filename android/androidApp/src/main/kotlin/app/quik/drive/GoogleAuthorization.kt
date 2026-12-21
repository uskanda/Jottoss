package app.quik.drive

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import app.quik.shared.googledrive.GoogleAccessTokenProvider
import app.quik.shared.googledrive.GoogleDriveConnector
import com.google.android.gms.auth.api.identity.AuthorizationRequest
import com.google.android.gms.auth.api.identity.AuthorizationResult
import com.google.android.gms.auth.api.identity.ClearTokenRequest
import com.google.android.gms.auth.api.identity.Identity
import com.google.android.gms.common.api.Scope
import com.google.android.gms.tasks.Task
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/** What asking Google for the Drive grant came to. */
sealed interface GrantState {
    data object Granted : GrantState

    /** The user has to agree on Google's consent screen; launch [intent] and pass the result to [GoogleAuthorization.finish]. */
    data class NeedsConsent(
        val intent: PendingIntent,
    ) : GrantState

    /** Google refused, most often because the app is not registered in a Google Cloud project (owner-steps.md). */
    data class Failed(
        val message: String,
    ) : GrantState
}

/**
 * The Google grant for the Drive scope, through Google Identity Services. Google finds the OAuth client by the app's
 * package name and signing certificate, so the app carries no client id. Tokens are asked for when needed and never
 * stored by the app.
 */
class GoogleAuthorization(
    context: Context,
) : GoogleAccessTokenProvider {
    private val appContext = context.applicationContext
    private val client by lazy { Identity.getAuthorizationClient(appContext) }
    private val request by lazy {
        AuthorizationRequest.builder().setRequestedScopes(listOf(Scope(GoogleDriveConnector.SCOPE))).build()
    }

    /** Null when Google would have to show the consent screen, which a background send cannot do. */
    override suspend fun accessToken(): String? {
        val result = client.authorize(request).await()
        return if (result.hasResolution()) null else result.accessToken
    }

    override suspend fun invalidate(token: String) {
        runCatching { client.clearToken(ClearTokenRequest.builder().setToken(token).build()).await() }
    }

    /** Asks for the grant from the destination screen. */
    suspend fun grant(): GrantState =
        try {
            state(client.authorize(request).await())
        } catch (e: Exception) {
            GrantState.Failed(e.message ?: e::class.java.simpleName)
        }

    /** Reads the result of the consent screen. */
    fun finish(data: Intent?): GrantState =
        try {
            state(client.getAuthorizationResultFromIntent(data))
        } catch (e: Exception) {
            GrantState.Failed(e.message ?: e::class.java.simpleName)
        }

    private fun state(result: AuthorizationResult): GrantState {
        val intent = result.pendingIntent
        return when {
            result.hasResolution() && intent != null -> GrantState.NeedsConsent(intent)
            result.accessToken != null -> GrantState.Granted
            else -> GrantState.Failed("アクセストークンを得られませんでした")
        }
    }

    private suspend fun <T> Task<T>.await(): T =
        suspendCancellableCoroutine { continuation ->
            addOnSuccessListener { continuation.resume(it) }
            addOnFailureListener { continuation.resumeWithException(it) }
            addOnCanceledListener { continuation.cancel() }
        }
}
