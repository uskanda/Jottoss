package app.quik.shared.inbox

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
