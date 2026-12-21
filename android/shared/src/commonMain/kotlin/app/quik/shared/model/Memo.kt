package app.quik.shared.model

/** The kinds of content a memo can hold (capture spec, "扱う内容の種類"). */
enum class ContentKind {
    TEXT,
    URL,
    IMAGE,
    PDF,

    /** Only added by importing an X post or by sync; no capture entry point takes a video. */
    VIDEO,
}

/** Where a memo was captured. */
enum class EntryPoint {
    SHARE,
    WIDGET,
    TILE,
    APP,

    /** Recorded in the web app and received by sync. */
    WEB,
}

data class Memo(
    val id: String,
    val body: String,
    val createdAtEpochMillis: Long,
    val entryPoint: EntryPoint,
    /** Package name of the app that shared the content, when the OS tells us. */
    val sourceApp: String? = null,
    /** False until the rules have been evaluated for this memo. */
    val evaluated: Boolean = false,
    val archivedAtEpochMillis: Long? = null,
    /** When the body or attachments last changed; 0 means never since creation. */
    val updatedAtEpochMillis: Long = 0,
)

/** A file attached to a memo, copied into the app's own storage. */
data class Attachment(
    val id: String,
    val memoId: String,
    val path: String,
    val mimeType: String,
    val fileName: String,
    val sizeBytes: Long,
    /** True when the file is also stored on the sync server. */
    val remote: Boolean = false,
)

private val URL_PATTERN = Regex("""https?://[^\s<>"']+""")

/** URLs found in the memo body, in order of appearance. */
fun extractUrls(body: String): List<String> = URL_PATTERN.findAll(body).map { it.value }.toList()

/** The kinds a memo holds, derived from its body and attachments. */
fun contentKinds(
    body: String,
    attachments: List<Attachment>,
): Set<ContentKind> =
    buildSet {
        val urls = extractUrls(body)
        if (urls.isNotEmpty()) add(ContentKind.URL)
        if (body.isNotBlank() && URL_PATTERN.replace(body, "").isNotBlank()) add(ContentKind.TEXT)
        attachments.forEach { attachment ->
            when {
                attachment.mimeType.startsWith("image/") -> add(ContentKind.IMAGE)
                attachment.mimeType == "application/pdf" -> add(ContentKind.PDF)
                attachment.mimeType.startsWith("video/") -> add(ContentKind.VIDEO)
            }
        }
    }
