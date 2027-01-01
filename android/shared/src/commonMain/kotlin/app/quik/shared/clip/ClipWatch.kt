package app.quik.shared.clip

/** What the device tells about the clip on the clipboard without giving its text. */
data class ClipInfo(
    /** When it was copied, in epoch milliseconds; 0 when the device does not say. */
    val timestamp: Long,
    val hasText: Boolean,
    /** The app that copied it marked it as sensitive, as password managers do. */
    val sensitive: Boolean,
)

/**
 * Chooses which copies go to Jottoss (docs/android.md, "コピーしたURLを送る"). It watches from [since]: what was on the
 * clipboard before that is never read.
 */
class ClipWatch(
    private val since: Long,
) {
    private var lastTimestamp = 0L
    private val sentAt = mutableMapOf<String, Long>()

    /** True when [clip] is a new copy whose text may be read. Each copy is admitted once. */
    fun admits(clip: ClipInfo): Boolean {
        if (clip.timestamp <= since || clip.timestamp == lastTimestamp) return false
        lastTimestamp = clip.timestamp
        return clip.hasText && !clip.sensitive
    }

    /** Lets the last admitted copy be admitted once more, after a read of it that did not happen. */
    fun readAgain() {
        lastTimestamp = 0L
    }

    /** The URLs in [text] to send at [now]. One sent less than [RESEND_AFTER_MS] ago is left out: apps copy twice. */
    fun urlsToSend(
        text: String,
        now: Long,
    ): List<String> {
        sentAt.entries.removeAll { now - it.value >= RESEND_AFTER_MS }
        return urlsIn(text).filter { it !in sentAt }.onEach { sentAt[it] = now }
    }

    companion object {
        const val RESEND_AFTER_MS = 60_000L
    }
}

private val SCHEME = Regex("""https?://""")
private const val URL_MARKS = "-._~:/?#[]@!$&'()*+,;=%"
private const val SENTENCE_END = ".,;:!?'"

/** A letter or digit of any script counts: a browser may copy `https://ja.wikipedia.org/wiki/東京` as it reads. */
private fun Char.isUrlChar(): Boolean = isLetterOrDigit() || this in URL_MARKS

/**
 * The http and https URLs in [text], in order, each once. A URL ends at a space or at punctuation that is no part of
 * a URL, such as 「。」; the marks a sentence puts after a URL are not part of it.
 */
fun urlsIn(text: String): List<String> =
    SCHEME
        .findAll(text)
        .map { match ->
            var url = match.value + text.substring(match.range.last + 1).takeWhile { it.isUrlChar() }
            while (true) {
                val last = url.last()
                val closesNothing = last == ')' && url.count { it == '(' } < url.count { it == ')' }
                if (last !in SENTENCE_END && !closesNothing) break
                url = url.dropLast(1)
            }
            url
        }.filter { it.substringAfter("://").isNotEmpty() }
        .distinct()
        .toList()

/**
 * Whether the label of what was tapped, or a toast, reads like a copy. Used on phones that do not show the system's
 * copy panel. A wrong yes costs one look at the clipboard, which sends nothing unless there is a new copy.
 */
fun readsLikeCopy(text: String): Boolean {
    val lower = text.lowercase()
    if ("copyright" in lower || "コピーライト" in text) return false
    return "コピー" in text || COPY_WORD.containsMatchIn(lower)
}

private val COPY_WORD = Regex("""\bcop(y|ied)\b""")
