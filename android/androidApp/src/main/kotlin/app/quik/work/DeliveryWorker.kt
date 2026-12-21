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
import app.quik.shared.delivery.Outcome
import app.quik.shared.inbox.DeliveryScheduler
import java.time.Duration

/** Sends one delivery when the device is online; retries are counted by DeliveryPolicy (delivery spec). */
class DeliveryWorker(
    context: Context,
    params: WorkerParameters,
) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val id = inputData.getString(KEY_DELIVERY) ?: return Result.failure()
        return when (applicationContext.container.deliveries.run(id)) {
            Outcome.Retry -> Result.retry()
            Outcome.Sent, Outcome.Failed, null -> Result.success()
        }
    }

    companion object {
        const val KEY_DELIVERY = "delivery"

        fun uniqueName(deliveryId: String) = "delivery-$deliveryId"
    }
}

/** One unique WorkManager job per delivery, named after the delivery id (design.md, decision 5). */
class WorkManagerDeliveryScheduler(
    private val context: Context,
) : DeliveryScheduler {
    override fun schedule(deliveryId: String) {
        val request =
            OneTimeWorkRequestBuilder<DeliveryWorker>()
                .setInputData(workDataOf(DeliveryWorker.KEY_DELIVERY to deliveryId))
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, Duration.ofSeconds(30))
                .build()
        WorkManager.getInstance(context).enqueueUniqueWork(DeliveryWorker.uniqueName(deliveryId), ExistingWorkPolicy.KEEP, request)
    }

    override fun cancel(deliveryId: String) {
        WorkManager.getInstance(context).cancelUniqueWork(DeliveryWorker.uniqueName(deliveryId))
    }
}
