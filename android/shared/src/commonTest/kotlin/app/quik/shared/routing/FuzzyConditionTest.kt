package app.quik.shared.routing

import app.quik.shared.model.Condition
import app.quik.shared.model.ConditionCodec
import app.quik.shared.model.ContentKind
import app.quik.shared.model.EntryPoint
import app.quik.shared.model.Rule
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class FuzzyConditionTest {
    private val text = MemoFacts("読みたい本: 沈黙の春", EntryPoint.APP, null, emptyList())

    private fun rule(
        id: String,
        priority: Int,
        vararg conditions: Condition,
        enabled: Boolean = true,
        invalidReason: String? = null,
    ) = Rule(id, id, enabled, priority, conditions.toList(), "dest-$id", invalidReason = invalidReason)

    @Test
    fun fuzzyConditionIsStoredWithTheGlossarySpelling() {
        val conditions = listOf(Condition.KindIs(ContentKind.TEXT), Condition.Fuzzy("読みたい本の話題"))

        val json = ConditionCodec.encode(conditions)

        assertTrue(""""type":"fuzzy"""" in json, json)
        val decoded = ConditionCodec.decode(json)
        assertEquals(conditions, decoded.conditions)
        assertNull(decoded.invalidReason)
    }

    @Test
    fun fuzzyConditionNeverMatchesDeterministically() {
        assertFalse(Condition.Fuzzy("読みたい本の話題").matches(text))
        assertTrue(RuleEngine.evaluate(text, listOf(rule("books", 1, Condition.Fuzzy("読みたい本の話題")))).isEmpty())
    }

    @Test
    fun aRuleWithAFuzzyConditionUsesTheLlm() {
        assertTrue(rule("books", 1, Condition.KindIs(ContentKind.TEXT), Condition.Fuzzy("読みたい本の話題")).usesLlm)
        assertFalse(rule("text", 1, Condition.KindIs(ContentKind.TEXT)).usesLlm)
    }

    @Test
    fun candidatesAreEnabledValidFuzzyRulesWhoseDeterministicConditionsHold() {
        val rules =
            listOf(
                rule("low", 5, Condition.Fuzzy("料理の話題")),
                rule("books", 1, Condition.KindIs(ContentKind.TEXT), Condition.Fuzzy("読みたい本の話題")),
                rule("receipts", 2, Condition.KindIs(ContentKind.IMAGE), Condition.Fuzzy("レシートの写真")),
                rule("deterministic", 3, Condition.KeywordContains("本")),
                rule("disabled", 4, Condition.Fuzzy("無効"), enabled = false),
                rule("unreadable", 6, Condition.Fuzzy("読めない"), invalidReason = "このアプリが知らない条件の種類"),
            )

        assertEquals(listOf("books", "low"), RuleEngine.fuzzyCandidates(text, rules).map { it.id })
    }

    @Test
    fun blankFuzzyTextIsRejected() {
        assertEquals(listOf(RuleError.BlankValue), RuleValidator.validate(rule("books", 1, Condition.Fuzzy("  "))))
    }

    @Test
    fun fuzzyTextIsLimitedTo500Characters() {
        assertTrue(RuleValidator.validate(rule("books", 1, Condition.Fuzzy("あ".repeat(500)))).isEmpty())
        assertEquals(listOf(RuleError.FuzzyTooLong), RuleValidator.validate(rule("books", 1, Condition.Fuzzy("あ".repeat(501)))))
    }
}
