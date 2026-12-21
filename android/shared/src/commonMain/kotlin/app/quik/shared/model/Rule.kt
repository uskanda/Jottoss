package app.quik.shared.model

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/** How a matched rule sends: straight away, or after the user confirms. */
@Serializable
enum class SendMode {
    AUTO,
    CONFIRM,
}

/**
 * One condition of a rule. Every kind but [Fuzzy] is deterministic: its truth follows mechanically from the memo.
 * [Fuzzy] is written in natural language and judged by an LLM.
 */
@Serializable
sealed interface Condition {
    @Serializable
    @SerialName("kind")
    data class KindIs(
        val kind: ContentKind,
    ) : Condition

    @Serializable
    @SerialName("entryPoint")
    data class EntryPointIs(
        val entryPoint: EntryPoint,
    ) : Condition

    @Serializable
    @SerialName("sourceApp")
    data class SourceAppIs(
        val packageName: String,
    ) : Condition

    @Serializable
    @SerialName("keyword")
    data class KeywordContains(
        val keyword: String,
    ) : Condition

    @Serializable
    @SerialName("regex")
    data class RegexMatches(
        val pattern: String,
    ) : Condition

    @Serializable
    @SerialName("urlDomain")
    data class UrlDomainIs(
        val domain: String,
    ) : Condition

    /** Natural-language text an LLM judges the memo against (glossary: 自然文の条件, "fuzzy condition"). */
    @Serializable
    @SerialName("fuzzy")
    data class Fuzzy(
        val text: String,
    ) : Condition {
        companion object {
            const val MAX_LENGTH = 500
        }
    }
}

data class Rule(
    val id: String,
    val name: String,
    val enabled: Boolean,
    /** Lower number is evaluated first. */
    val priority: Int,
    val conditions: List<Condition>,
    val destinationId: String,
    val sendMode: SendMode = SendMode.AUTO,
    /** True: evaluate the next rule after this one matches. False: stop here. */
    val continueEvaluation: Boolean = false,
    /** Set when the stored rule cannot be evaluated, for example an unknown condition kind. */
    val invalidReason: String? = null,
) {
    /**
     * True when the rule has a fuzzy condition. Such a rule never matches deterministically, so a delivery that
     * names it was routed by the LLM's judgement (add-llm-routing design.md, decision 8).
     */
    val usesLlm: Boolean get() = conditions.any { it is Condition.Fuzzy }
}
