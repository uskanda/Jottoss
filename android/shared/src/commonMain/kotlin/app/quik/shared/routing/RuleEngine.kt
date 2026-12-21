package app.quik.shared.routing

import app.quik.shared.model.Attachment
import app.quik.shared.model.Condition
import app.quik.shared.model.EntryPoint
import app.quik.shared.model.Rule
import app.quik.shared.model.SendMode
import app.quik.shared.model.contentKinds
import app.quik.shared.model.extractUrls

/** What the rules need to know about a memo. */
data class MemoFacts(
    val body: String,
    val entryPoint: EntryPoint,
    val sourceApp: String?,
    val attachments: List<Attachment>,
)

/** One destination a matched rule assigns to the memo. */
data class RoutingDecision(
    val ruleId: String,
    val destinationId: String,
    val sendMode: SendMode,
)

fun Condition.matches(facts: MemoFacts): Boolean =
    when (this) {
        is Condition.KindIs -> kind in contentKinds(facts.body, facts.attachments)
        is Condition.EntryPointIs -> entryPoint == facts.entryPoint
        is Condition.SourceAppIs -> packageName == facts.sourceApp
        is Condition.KeywordContains -> keyword.isNotBlank() && facts.body.contains(keyword, ignoreCase = true)
        is Condition.RegexMatches -> runCatching { Regex(pattern).containsMatchIn(facts.body) }.getOrDefault(false)
        is Condition.UrlDomainIs -> extractUrls(facts.body).mapNotNull(::hostOf).any { it.isWithin(domain) }
        // Only the LLM can say a fuzzy condition holds; here it never does, so no rule with one matches without it.
        is Condition.Fuzzy -> false
    }

/** The host of an http(s) URL, lower-cased, without user info or port. */
internal fun hostOf(url: String): String? {
    val afterScheme = url.substringAfter("://", missingDelimiterValue = "").ifEmpty { return null }
    val authority = afterScheme.takeWhile { it != '/' && it != '?' && it != '#' }
    val host = authority.substringAfterLast('@').substringBefore(':')
    return host.lowercase().ifEmpty { null }
}

private fun String.isWithin(domain: String): Boolean {
    val d = domain.trim().trimStart('.').lowercase()
    return d.isNotEmpty() && (this == d || endsWith(".$d"))
}

/**
 * Deterministic routing (routing-rules spec). Enabled, valid rules run in priority order; a rule matches when
 * all of its conditions hold; a matching rule set to stop ends the evaluation.
 */
object RuleEngine {
    fun evaluate(
        facts: MemoFacts,
        rules: List<Rule>,
    ): List<RoutingDecision> {
        val decisions = mutableListOf<RoutingDecision>()
        for (rule in rules.filter { it.enabled && it.invalidReason == null }.sortedBy { it.priority }) {
            val matched = rule.conditions.isNotEmpty() && rule.conditions.all { it.matches(facts) }
            if (!matched) continue
            decisions += RoutingDecision(rule.id, rule.destinationId, rule.sendMode)
            if (!rule.continueEvaluation) break
        }
        return decisions
    }

    /**
     * The rules an LLM is asked about (llm-routing spec): enabled, valid rules with at least one fuzzy condition
     * whose deterministic conditions all hold, in priority order.
     */
    fun fuzzyCandidates(
        facts: MemoFacts,
        rules: List<Rule>,
    ): List<Rule> =
        rules
            .filter { it.enabled && it.invalidReason == null && it.usesLlm }
            .filter { rule -> rule.conditions.filter { it !is Condition.Fuzzy }.all { it.matches(facts) } }
            .sortedBy { it.priority }
}
