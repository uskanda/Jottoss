package app.quik.work

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import app.quik.container
import app.quik.shared.xpost.XImportScheduler
import java.time.Duration

/**
 * Imports a memo's X posts again once the device is online and then runs the rules (x-post-media spec,
 * "取得できないときもメモを失わない"). The last of [MAX_ATTEMPTS] runs the rules even when the import still fails.
 */
class XImportWorker(
    context: Context,
    params: WorkerParameters,
) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val memoId = inputData.getString(KEY_MEMO) ?: return Result.failure()
        val last = runAttemptCount + 1 >= MAX_ATTEMPTS
        // A failed try asks the scheduler for another one; this job is still running then, so that request changes nothing.
        val evaluated = applicationContext.container.inbox.evaluate(memoId, lastAttempt = last)
        return if (evaluated) Result.success() else Result.retry()
    }

    companion object {
        const val KEY_MEMO = "memo"
        const val MAX_ATTEMPTS = 5

        fun uniqueName(memoId: String) = "x-import-$memoId"
    }
}

/** One unique WorkManager job per memo that waits for its posts; no list of waiting memos is kept in the database. */
class WorkManagerXImportScheduler(
    private val context: Context,
) : XImportScheduler {
    override fun schedule(memoId: String) {
        val request =
            OneTimeWorkRequestBuilder<XImportWorker>()
                .setInputData(workDataOf(XImportWorker.KEY_MEMO to memoId))
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, Duration.ofSeconds(30))
                .build()
        WorkManager.getInstance(context).enqueueUniqueWork(XImportWorker.uniqueName(memoId), ExistingWorkPolicy.KEEP, request)
    }

    override fun cancel(memoId: String) {
        WorkManager.getInstance(context).cancelUniqueWork(XImportWorker.uniqueName(memoId))
    }
}
