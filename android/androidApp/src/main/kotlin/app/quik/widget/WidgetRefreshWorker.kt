package app.quik.widget

import android.content.Context
import android.provider.MediaStore
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters

/**
 * Updates the widget. The watching variant is triggered by new images in MediaStore; content-triggered work runs
 * once, so each run registers the next watch.
 */
class WidgetRefreshWorker(
    context: Context,
    params: WorkerParameters,
) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        WidgetRefresh.update(applicationContext)
        if (tags.contains(TAG_WATCH)) watch(applicationContext, replace = true)
        return Result.success()
    }

    companion object {
        private const val WATCH = "widget-watch-images"
        private const val NOW = "widget-refresh-now"
        private const val TAG_WATCH = "watch"

        fun watch(
            context: Context,
            replace: Boolean = false,
        ) {
            val constraints =
                Constraints
                    .Builder()
                    .addContentUriTrigger(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, true)
                    .setTriggerContentUpdateDelay(java.time.Duration.ofSeconds(1))
                    .build()
            val request =
                OneTimeWorkRequestBuilder<WidgetRefreshWorker>()
                    .setConstraints(constraints)
                    .addTag(TAG_WATCH)
                    .build()
            val policy = if (replace) ExistingWorkPolicy.APPEND_OR_REPLACE else ExistingWorkPolicy.KEEP
            WorkManager.getInstance(context).enqueueUniqueWork(WATCH, policy, request)
        }

        fun enqueueNow(context: Context) {
            WorkManager
                .getInstance(context)
                .enqueueUniqueWork(NOW, ExistingWorkPolicy.REPLACE, OneTimeWorkRequestBuilder<WidgetRefreshWorker>().build())
        }
    }
}
