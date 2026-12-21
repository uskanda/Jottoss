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
import app.quik.shared.inbox.JudgeOutcome
import app.quik.shared.llm.JudgeScheduler
import app.quik.shared.llm.UnavailableReason
import java.time.Duration

/**
 * Asks the LLM again about one memo once the device is online, after a temporary failure (llm-routing spec,
 * "一時的な失敗の再判定"). Gives up after [MAX_ATTEMPTS]; the memo stays unprocessed in the Inbox either way.
 */
class JudgeWorker(
    context: Context,
    params: WorkerParameters,
) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val memoId = inputData.getString(KEY_MEMO) ?: return Result.failure()
        val outcome = applicationContext.container.inbox.judge(memoId)
        val temporary = outcome is JudgeOutcome.Unavailable && outcome.reason == UnavailableReason.TEMPORARY
        return if (temporary && runAttemptCount + 1 < MAX_ATTEMPTS) Result.retry() else Result.success()
    }

    companion object {
        const val KEY_MEMO = "memo"
        const val MAX_ATTEMPTS = 5

        fun uniqueName(memoId: String) = "judge-$memoId"
    }
}

/** One unique WorkManager job per memo that waits for a judgement; no list of waiting memos is kept in the database. */
class WorkManagerJudgeScheduler(
    private val context: Context,
) : JudgeScheduler {
    override fun schedule(memoId: String) {
        val request =
            OneTimeWorkRequestBuilder<JudgeWorker>()
                .setInputData(workDataOf(JudgeWorker.KEY_MEMO to memoId))
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, Duration.ofSeconds(30))
                .build()
        WorkManager.getInstance(context).enqueueUniqueWork(JudgeWorker.uniqueName(memoId), ExistingWorkPolicy.KEEP, request)
    }

    override fun cancel(memoId: String) {
        WorkManager.getInstance(context).cancelUniqueWork(JudgeWorker.uniqueName(memoId))
    }
}
