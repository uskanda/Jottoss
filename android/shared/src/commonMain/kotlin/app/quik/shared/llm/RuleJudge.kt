package app.quik.shared.llm

import app.quik.shared.model.ContentKind

/** What the LLM is told about a memo: its body and its kinds. Attachment contents and file names are never sent. */
data class JudgeMemo(
    val body: String,
    val kinds: Set<ContentKind>,
)

/** A rule the LLM is asked about: its id and the texts of its fuzzy conditions, all of which must hold. */
data class JudgeCandidate(
    val ruleId: String,
    val conditions: List<String>,
)

/** Why no judgement was obtained. */
enum class UnavailableReason {
    /** The LLM is switched off or has no API key. Nothing was sent. */
    NOT_CONFIGURED,

    /** Worth trying again later: no network, a timeout, a rate limit, a server error. */
    TEMPORARY,

    /** Trying again would fail the same way: a rejected key, a refused request, an answer that cannot be used. */
    PERMANENT,
}

sealed interface JudgeResult {
    /** The ids of the candidates the memo matches; empty when it matches none. */
    data class Matched(
        val ruleIds: List<String>,
    ) : JudgeResult

    /** [message] is shown to the user. */
    data class Unavailable(
        val reason: UnavailableReason,
        val message: String,
    ) : JudgeResult
}

/** Judges fuzzy conditions (llm-routing spec). Never throws for a failed judgement; it returns [JudgeResult.Unavailable]. */
fun interface RuleJudge {
    suspend fun judge(
        memo: JudgeMemo,
        candidates: List<JudgeCandidate>,
    ): JudgeResult
}

/** Judges a memo again in the background once the device is online (WorkManager on Android). */
interface JudgeScheduler {
    fun schedule(memoId: String)

    fun cancel(memoId: String)
}

/** What the Inbox needs to route by the LLM's judgement. */
class LlmRouting(
    val judge: RuleJudge,
    val scheduler: JudgeScheduler,
) {
    companion object {
        /** A longer body is not sent, and not cut short either: the memo stays unprocessed (llm-routing spec). */
        const val MAX_BODY_CHARS = 20_000
    }
}
