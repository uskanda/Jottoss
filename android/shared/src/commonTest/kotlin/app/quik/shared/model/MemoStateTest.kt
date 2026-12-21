package app.quik.shared.model

import kotlin.test.Test
import kotlin.test.assertEquals

class MemoStateTest {
    private fun delivery(status: DeliveryStatus) =
        Delivery(
            id = "d-$status",
            memoId = "m1",
            destinationId = "dest",
            ruleId = null,
            status = status,
        )

    @Test
    fun memoWithoutDeliveriesIsUnprocessed() {
        assertEquals(MemoState.UNPROCESSED, memoState(emptyList()))
    }

    @Test
    fun singleDeliveryDecidesTheState() {
        assertEquals(MemoState.SENT, memoState(listOf(delivery(DeliveryStatus.SENT))))
        assertEquals(MemoState.PENDING, memoState(listOf(delivery(DeliveryStatus.PENDING))))
        assertEquals(
            MemoState.AWAITING_CONFIRMATION,
            memoState(listOf(delivery(DeliveryStatus.AWAITING_CONFIRMATION))),
        )
        assertEquals(MemoState.FAILED, memoState(listOf(delivery(DeliveryStatus.FAILED))))
    }

    @Test
    fun failureWinsOverEverySuccess() {
        val deliveries = listOf(delivery(DeliveryStatus.SENT), delivery(DeliveryStatus.FAILED))
        assertEquals(MemoState.FAILED, memoState(deliveries))
    }

    @Test
    fun priorityIsFailedThenAwaitingThenPendingThenSent() {
        assertEquals(
            MemoState.AWAITING_CONFIRMATION,
            memoState(
                listOf(
                    delivery(DeliveryStatus.SENT),
                    delivery(DeliveryStatus.PENDING),
                    delivery(DeliveryStatus.AWAITING_CONFIRMATION),
                ),
            ),
        )
        assertEquals(
            MemoState.PENDING,
            memoState(listOf(delivery(DeliveryStatus.SENT), delivery(DeliveryStatus.PENDING))),
        )
    }
}
