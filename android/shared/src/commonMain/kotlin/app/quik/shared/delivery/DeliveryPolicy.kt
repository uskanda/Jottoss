package app.quik.shared.delivery

import app.quik.shared.model.Delivery
import app.quik.shared.model.DeliveryStatus

sealed interface Outcome {
    data object Sent : Outcome

    data object Retry : Outcome

    data object Failed : Outcome
}

data class Step(
    val delivery: Delivery,
    val outcome: Outcome,
)

object DeliveryPolicy {
    /** One first attempt plus this many retries. */
    const val MAX_RETRIES = 5

    fun next(
        delivery: Delivery,
        result: SendResult,
        nowMillis: Long,
    ): Step {
        val attempted = delivery.copy(attempts = delivery.attempts + 1)
        return when (result) {
            SendResult.Success ->
                Step(
                    attempted.copy(status = DeliveryStatus.SENT, lastError = null, sentAtEpochMillis = nowMillis),
                    Outcome.Sent,
                )
            is SendResult.Permanent -> Step(attempted.copy(status = DeliveryStatus.FAILED, lastError = result.reason), Outcome.Failed)
            is SendResult.Retryable ->
                if (attempted.attempts > MAX_RETRIES) {
                    Step(attempted.copy(status = DeliveryStatus.FAILED, lastError = result.reason), Outcome.Failed)
                } else {
                    Step(attempted.copy(status = DeliveryStatus.PENDING, lastError = result.reason), Outcome.Retry)
                }
        }
    }
}
