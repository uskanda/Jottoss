package app.quik.net

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.stateIn

/**
 * Whether the device has a network at all. Having one does not mean the server answers; a failed call tells that
 * (docs/android.md, "通信できないとき").
 */
class Connectivity(
    context: Context,
    scope: CoroutineScope,
) {
    private val manager = context.getSystemService(ConnectivityManager::class.java)

    val online: StateFlow<Boolean> =
        callbackFlow {
            val callback =
                object : ConnectivityManager.NetworkCallback() {
                    override fun onAvailable(network: Network) {
                        trySend(true)
                    }

                    override fun onLost(network: Network) {
                        trySend(false)
                    }
                }
            trySend(manager.activeNetwork != null)
            manager.registerDefaultNetworkCallback(callback)
            awaitClose { manager.unregisterNetworkCallback(callback) }
        }.stateIn(scope, SharingStarted.WhileSubscribed(STOP_MILLIS), manager.activeNetwork != null)

    private companion object {
        const val STOP_MILLIS = 5_000L
    }
}
