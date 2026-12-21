package app.quik.shared.delivery

import app.quik.shared.db.QuikDatabase
import app.quik.shared.db.toEntity
import app.quik.shared.db.toModel
import app.quik.shared.inbox.Clock
import app.quik.shared.inbox.InboxNotifier
import app.quik.shared.model.Delivery
import app.quik.shared.model.DeliveryStatus
import app.quik.shared.model.DestinationConfig

/** Performs one pending delivery and records the result (delivery spec). */
class DeliveryRunner(
    private val db: QuikDatabase,
    private val destinations: DestinationRepository,
    private val connectorFor: (DestinationConfig) -> Connector,
    private val clock: Clock,
    private val notifier: InboxNotifier,
) {
    /** Returns null when there is nothing to send, for example when the delivery already succeeded. */
    suspend fun run(deliveryId: String): Outcome? {
        val delivery = db.deliveryDao().get(deliveryId)?.toModel() ?: return null
        if (delivery.status != DeliveryStatus.PENDING) return null
        val details = db.memoDao().getMemo(delivery.memoId) ?: return null

        val destination = destinations.get(delivery.destinationId)
        val secrets = destination?.let { destinations.secrets(it.id) }
        val result =
            when {
                destination == null -> SendResult.Permanent("転送先が削除されている")
                destination.needsSecretInput || secrets == null -> SendResult.Permanent("転送先の認証情報の入力が必要")
                else -> {
                    val connector = connectorFor(destination.config)
                    val attachments = details.attachments.map { it.toModel() }
                    val refusal = attachments.firstNotNullOfOrNull { connector.attachmentSupport.refusal(it) }
                    if (refusal != null) {
                        SendResult.Permanent(refusal)
                    } else {
                        connector.send(
                            delivery = delivery,
                            memo = details.memo.toModel(),
                            attachments = attachments,
                            config = destination.config,
                            secrets = secrets,
                        )
                    }
                }
            }
        val step = DeliveryPolicy.next(delivery, result, clock.nowMillis())
        db.deliveryDao().upsert(step.delivery.toEntity())
        when (step.outcome) {
            Outcome.Sent -> archiveWhenAllSent(step.delivery)
            Outcome.Failed -> notifier.deliveryFailed(step.delivery)
            Outcome.Retry -> Unit
        }
        return step.outcome
    }

    /** A memo whose every delivery succeeded leaves the Inbox for the archive (inbox spec, "アーカイブ"). */
    private suspend fun archiveWhenAllSent(delivery: Delivery) {
        val all = db.deliveryDao().forMemo(delivery.memoId)
        if (all.all { it.status == DeliveryStatus.SENT.name }) {
            db.memoDao().archive(delivery.memoId, clock.nowMillis())
            notifier.clear(delivery.memoId)
        }
    }
}
