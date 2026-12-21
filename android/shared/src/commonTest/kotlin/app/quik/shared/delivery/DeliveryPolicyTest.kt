package app.quik.shared.delivery

import app.quik.shared.model.Delivery
import app.quik.shared.model.DeliveryStatus
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs

class DeliveryPolicyTest {
    private val pending = Delivery("d", "m", "dest", null, DeliveryStatus.PENDING)

    @Test
    fun successMarksTheDeliverySent() {
        val step = DeliveryPolicy.next(pending, SendResult.Success, nowMillis = 42)
        assertEquals(DeliveryStatus.SENT, step.delivery.status)
        assertEquals(1, step.delivery.attempts)
        assertEquals(42L, step.delivery.sentAtEpochMillis)
        assertIs<Outcome.Sent>(step.outcome)
    }

    @Test
    fun temporaryFailureIsRetriedUntilFiveRetriesAreUsed() {
        var delivery = pending
        repeat(5) { i ->
            val step = DeliveryPolicy.next(delivery, SendResult.Retryable("503"), nowMillis = 0)
            assertIs<Outcome.Retry>(step.outcome, "attempt ${i + 1}")
            assertEquals(DeliveryStatus.PENDING, step.delivery.status)
            delivery = step.delivery
        }
        val sixth = DeliveryPolicy.next(delivery, SendResult.Retryable("503"), nowMillis = 0)
        assertIs<Outcome.Failed>(sixth.outcome)
        assertEquals(DeliveryStatus.FAILED, sixth.delivery.status)
        assertEquals(6, sixth.delivery.attempts)
        assertEquals("503", sixth.delivery.lastError)
    }

    @Test
    fun recoveryAfterOneTemporaryFailure() {
        val first = DeliveryPolicy.next(pending, SendResult.Retryable("503"), nowMillis = 0)
        val second = DeliveryPolicy.next(first.delivery, SendResult.Success, nowMillis = 1)
        assertEquals(DeliveryStatus.SENT, second.delivery.status)
    }

    @Test
    fun permanentFailureIsNotRetried() {
        val step = DeliveryPolicy.next(pending, SendResult.Permanent("401"), nowMillis = 0)
        assertIs<Outcome.Failed>(step.outcome)
        assertEquals(DeliveryStatus.FAILED, step.delivery.status)
        assertEquals("401", step.delivery.lastError)
    }

    @Test
    fun httpStatusClassification() {
        assertIs<SendResult.Success>(classifyHttpStatus(200))
        assertIs<SendResult.Success>(classifyHttpStatus(204))
        assertIs<SendResult.Retryable>(classifyHttpStatus(429))
        assertIs<SendResult.Retryable>(classifyHttpStatus(500))
        assertIs<SendResult.Retryable>(classifyHttpStatus(503))
        assertIs<SendResult.Permanent>(classifyHttpStatus(408))
        assertIs<SendResult.Permanent>(classifyHttpStatus(400))
        assertIs<SendResult.Permanent>(classifyHttpStatus(401))
        assertIs<SendResult.Permanent>(classifyHttpStatus(404))
        assertIs<SendResult.Permanent>(classifyHttpStatus(301))
    }
}
