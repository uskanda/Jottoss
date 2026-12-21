package app.quik.shared.inbox

import app.quik.shared.model.Delivery

fun interface Clock {
    fun nowMillis(): Long
}

fun interface IdGenerator {
    fun newId(): String
}

/** A file already copied into the app's own storage. */
data class StoredFile(
    val path: String,
    val mimeType: String,
    val fileName: String,
    val sizeBytes: Long,
)

/** Runs pending deliveries in the background (WorkManager on Android). */
interface DeliveryScheduler {
    fun schedule(deliveryId: String)

    fun cancel(deliveryId: String)
}

/** Tells the user about memos that need them. */
interface InboxNotifier {
    fun awaitingConfirmation(
        memoId: String,
        deliveries: List<Delivery>,
    )

    fun deliveryFailed(delivery: Delivery)

    fun clear(memoId: String)
}

/** Puts a file into the app's own attachment storage and returns its path. */
fun interface FileWriter {
    fun write(
        fileName: String,
        data: ByteArray,
    ): String
}

/** Deletes attachment files from the app's own storage. */
fun interface FileRemover {
    fun remove(path: String)
}
