package app.quik.work

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import app.quik.AppSettings
import app.quik.container
import java.util.concurrent.TimeUnit

/** Once a day, takes archived memos past the retention period off the device; the server keeps them. */
class RetentionWorker(
    context: Context,
    params: WorkerParameters,
) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val container = applicationContext.container
        container.inbox.releaseArchived(AppSettings(applicationContext).retentionDays, syncing = container.syncSettings.load() != null)
        return Result.success()
    }

    companion object {
        fun schedule(context: Context) {
            WorkManager
                .getInstance(context)
                .enqueueUniquePeriodicWork(
                    "retention",
                    ExistingPeriodicWorkPolicy.KEEP,
                    PeriodicWorkRequestBuilder<RetentionWorker>(1, TimeUnit.DAYS).build(),
                )
        }
    }
}
