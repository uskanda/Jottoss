package app.quik.work

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import app.quik.container
import app.quik.shared.sync.SyncOutcome
import java.time.Duration
import java.util.concurrent.TimeUnit

/** Syncs with the server when the device is online (sync spec, "同期する時機"). */
class SyncWorker(
    context: Context,
    params: WorkerParameters,
) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result =
        when (applicationContext.container.sync.run()) {
            is SyncOutcome.Failed -> Result.retry()
            SyncOutcome.Success, SyncOutcome.NotConfigured -> Result.success()
        }
}

/** Schedules [SyncWorker]. Nothing is scheduled while sync is not set up, so such a device never talks to a server. */
object SyncWork {
    private const val PERIODIC = "sync-periodic"
    private const val NOW = "sync-now"
    private const val PERIOD_MINUTES = 15L

    private val online = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()

    private fun isConfigured(context: Context) = context.container.syncSettings.load() != null

    /** Every 15 minutes. Call at app start and after the settings change. */
    fun schedulePeriodic(context: Context) {
        val work = WorkManager.getInstance(context)
        if (!isConfigured(context)) {
            work.cancelUniqueWork(PERIODIC)
            work.cancelUniqueWork(NOW)
            return
        }
        val request = PeriodicWorkRequestBuilder<SyncWorker>(PERIOD_MINUTES, TimeUnit.MINUTES).setConstraints(online).build()
        work.enqueueUniquePeriodicWork(PERIODIC, ExistingPeriodicWorkPolicy.KEEP, request)
    }

    /** One sync as soon as the device is online; a request made while a sync runs is queued behind it. */
    fun requestNow(context: Context) {
        if (!isConfigured(context)) return
        val request =
            OneTimeWorkRequestBuilder<SyncWorker>()
                .setConstraints(online)
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, Duration.ofSeconds(30))
                .build()
        WorkManager.getInstance(context).enqueueUniqueWork(NOW, ExistingWorkPolicy.APPEND_OR_REPLACE, request)
    }
}
