package app.quik.shared.routing

import app.quik.shared.model.Condition
import app.quik.shared.model.Rule
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class RuleValidatorTest {
    private fun rule(
        name: String = "画像",
        vararg conditions: Condition,
    ) = Rule(id = "r", name = name, enabled = true, priority = 1, conditions = conditions.toList(), destinationId = "d")

    @Test
    fun validRulePasses() {
        assertTrue(RuleValidator.validate(rule("画像", Condition.RegexMatches("\\d+円"))).isEmpty())
    }

    @Test
    fun unclosedParenthesisIsRejected() {
        assertEquals(
            listOf(RuleError.InvalidRegex("(abc")),
            RuleValidator.validate(rule("壊れた正規表現", Condition.RegexMatches("(abc"))),
        )
    }

    @Test
    fun ruleNeedsANameAndAtLeastOneCondition() {
        val errors = RuleValidator.validate(rule(" "))
        assertTrue(RuleError.BlankName in errors)
        assertTrue(RuleError.NoConditions in errors)
    }

    @Test
    fun blankKeywordAndDomainAreRejected() {
        val errors = RuleValidator.validate(rule("空", Condition.KeywordContains(" "), Condition.UrlDomainIs("")))
        assertEquals(listOf(RuleError.BlankValue, RuleError.BlankValue), errors)
    }
}
