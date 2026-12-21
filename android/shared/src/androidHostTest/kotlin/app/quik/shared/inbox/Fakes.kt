package app.quik.shared.inbox

import app.quik.shared.model.Delivery

class RecordingScheduler : DeliveryScheduler {
    val scheduled = mutableListOf<String>()
    val cancelled = mutableListOf<String>()

    override fun schedule(deliveryId: String) {
        scheduled += deliveryId
    }

    override fun cancel(deliveryId: String) {
        cancelled += deliveryId
    }
}

class RecordingNotifier : InboxNotifier {
    val awaiting = mutableListOf<String>()
    val failed = mutableListOf<String>()
    val cleared = mutableListOf<String>()

    override fun awaitingConfirmation(
        memoId: String,
        deliveries: List<Delivery>,
    ) {
        awaiting += memoId
    }

    override fun deliveryFailed(delivery: Delivery) {
        failed += delivery.id
    }

    override fun clear(memoId: String) {
        cleared += memoId
    }
}
