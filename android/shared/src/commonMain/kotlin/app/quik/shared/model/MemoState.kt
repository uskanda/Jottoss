package app.quik.shared.model

/** The single state shown for a memo, derived from its deliveries. */
enum class MemoState {
    UNPROCESSED,
    AWAITING_CONFIRMATION,
    PENDING,
    SENT,
    FAILED,
}

/**
 * Failed wins, then awaiting confirmation, then pending, then sent (inbox spec, "メモの状態").
 * A memo with no deliveries is unprocessed.
 */
fun memoState(deliveries: List<Delivery>): MemoState = memoStateOf(deliveries.map { it.status }.toSet())

fun memoStateOf(statuses: Set<DeliveryStatus>): MemoState =
    when {
        statuses.isEmpty() -> MemoState.UNPROCESSED
        DeliveryStatus.FAILED in statuses -> MemoState.FAILED
        DeliveryStatus.AWAITING_CONFIRMATION in statuses -> MemoState.AWAITING_CONFIRMATION
        DeliveryStatus.PENDING in statuses -> MemoState.PENDING
        else -> MemoState.SENT
    }
