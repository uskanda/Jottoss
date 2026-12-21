package app.quik.shared.routing

import app.quik.shared.model.Condition
import app.quik.shared.model.Rule

sealed interface RuleError {
    data object BlankName : RuleError

    data object NoConditions : RuleError

    data object BlankValue : RuleError

    data object FuzzyTooLong : RuleError

    data class InvalidRegex(
        val pattern: String,
    ) : RuleError
}

object RuleValidator {
    /** Errors that keep the rule from being saved; empty when the rule is valid. */
    fun validate(rule: Rule): List<RuleError> =
        buildList {
            if (rule.name.isBlank()) add(RuleError.BlankName)
            if (rule.conditions.isEmpty()) add(RuleError.NoConditions)
            rule.conditions.forEach { condition ->
                when (condition) {
                    is Condition.KeywordContains -> if (condition.keyword.isBlank()) add(RuleError.BlankValue)
                    is Condition.UrlDomainIs -> if (condition.domain.isBlank()) add(RuleError.BlankValue)
                    is Condition.SourceAppIs -> if (condition.packageName.isBlank()) add(RuleError.BlankValue)
                    is Condition.RegexMatches ->
                        when {
                            condition.pattern.isEmpty() -> add(RuleError.BlankValue)
                            runCatching { Regex(condition.pattern) }.isFailure -> add(RuleError.InvalidRegex(condition.pattern))
                        }
                    is Condition.Fuzzy ->
                        when {
                            condition.text.isBlank() -> add(RuleError.BlankValue)
                            condition.text.length > Condition.Fuzzy.MAX_LENGTH -> add(RuleError.FuzzyTooLong)
                        }
                    is Condition.KindIs, is Condition.EntryPointIs -> Unit
                }
            }
        }
}
