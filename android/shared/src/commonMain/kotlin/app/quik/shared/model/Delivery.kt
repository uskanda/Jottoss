package app.quik.shared.model

/** The state of one send of one memo to one destination. */
enum class DeliveryStatus {
    AWAITING_CONFIRMATION,
    PENDING,
    SENT,
    FAILED,
}

/** One send of a memo to one destination. A memo routed to two destinations has two deliveries. */
data class Delivery(
    val id: String,
    val memoId: String,
    val destinationId: String,
    /** The rule that routed the memo; null when the user routed it by hand. */
    val ruleId: String?,
    val status: DeliveryStatus,
    val attempts: Int = 0,
    val lastError: String? = null,
    val sentAtEpochMillis: Long? = null,
)
