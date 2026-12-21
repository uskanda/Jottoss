package app.quik.shared.xpost

import app.quik.shared.inbox.FileWriter

/** One image or video of a post. [urls] are the files to try, best first: one for a photo, the MP4s of a video. */
data class XMedia(
    val key: String,
    val video: Boolean,
    val urls: List<String>,
)

/** What the import takes from a post: its media and the pages it links to, with short links resolved. */
data class XPost(
    val id: String,
    val media: List<XMedia>,
    val links: List<String>,
)

/** Why a post was not read. */
enum class XFailure {
    /** The import is switched off or has no Bearer Token. Nothing was sent. */
    NOT_CONFIGURED,

    /** Worth trying again later: no network, a rate limit, a server error. */
    TEMPORARY,

    /** Trying again would fail the same way: a rejected token, no credits, a post that cannot be read. */
    PERMANENT,
}

sealed interface XReadResult {
    data class Read(
        val post: XPost,
    ) : XReadResult

    /** [message] is shown to the user. */
    data class Unavailable(
        val reason: XFailure,
        val message: String,
    ) : XReadResult
}

/** Reads one post. Never throws for a failed read; it returns [XReadResult.Unavailable]. */
fun interface XPostReader {
    suspend fun read(id: String): XReadResult
}

/** The outcome of fetching one image or video. */
sealed interface XDownload {
    class Got(
        val bytes: ByteArray,
        val fileName: String,
        val mimeType: String,
    ) : XDownload

    /** Every file offered is over the size limit. */
    data object TooLarge : XDownload

    /** Nothing that may be fetched, or the file is gone; trying again would not help. */
    data object Skipped : XDownload

    data class Temporary(
        val message: String,
    ) : XDownload
}

/** Fetches the file of one image or video. Never throws for a failed download. */
fun interface XMediaDownloader {
    suspend fun download(media: XMedia): XDownload
}

/** Imports a memo's posts again in the background once the device is online (WorkManager on Android). */
interface XImportScheduler {
    fun schedule(memoId: String)

    fun cancel(memoId: String)
}

/** What the Inbox needs to import X posts (x-post-media spec). */
class XImport(
    val reader: XPostReader,
    val downloader: XMediaDownloader,
    /** Puts a downloaded file into the app's own storage, next to the other attachments. */
    val files: FileWriter,
    val scheduler: XImportScheduler,
) {
    companion object {
        /** Posts read for one memo, in order of appearance; each read is billed by X. */
        const val MAX_POSTS = 3

        /** The largest file taken; the same as the sync server's and the Google Drive connector's limit. */
        const val MAX_MEDIA_BYTES = 25L * 1024 * 1024
    }
}
