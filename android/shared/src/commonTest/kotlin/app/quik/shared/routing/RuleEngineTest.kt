package app.quik.shared.routing

import app.quik.shared.model.Attachment
import app.quik.shared.model.Condition
import app.quik.shared.model.ContentKind
import app.quik.shared.model.EntryPoint
import app.quik.shared.model.Rule
import app.quik.shared.model.SendMode
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class RuleEngineTest {
    private val imageFromBrowser =
        MemoFacts(
            body = "",
            entryPoint = EntryPoint.SHARE,
            sourceApp = "com.example.browser",
            attachments = listOf(Attachment("a", "m", "/p", "image/jpeg", "p.jpg", 1)),
        )

    private fun rule(
        id: String,
        priority: Int,
        vararg conditions: Condition,
        sendMode: SendMode = SendMode.AUTO,
        continueEvaluation: Boolean = false,
        enabled: Boolean = true,
        invalidReason: String? = null,
    ) = Rule(
        id = id,
        name = id,
        enabled = enabled,
        priority = priority,
        conditions = conditions.toList(),
        destinationId = "dest-$id",
        sendMode = sendMode,
        continueEvaluation = continueEvaluation,
        invalidReason = invalidReason,
    )

    @Test
    fun noRuleMatchesLeavesTheMemoUnrouted() {
        val rules = listOf(rule("pdf", 1, Condition.KindIs(ContentKind.PDF)))
        assertTrue(RuleEngine.evaluate(imageFromBrowser, rules).isEmpty())
    }

    @Test
    fun everyConditionMustHold() {
        val rules =
            listOf(
                rule("photos", 1, Condition.KindIs(ContentKind.IMAGE), Condition.SourceAppIs("com.example.photos")),
            )
        assertTrue(RuleEngine.evaluate(imageFromBrowser, rules).isEmpty())
    }

    @Test
    fun stopRuleEndsTheEvaluation() {
        val rules =
            listOf(
                rule("second", 2, Condition.KindIs(ContentKind.IMAGE)),
                rule("first", 1, Condition.KindIs(ContentKind.IMAGE)),
            )
        assertEquals(listOf("dest-first"), RuleEngine.evaluate(imageFromBrowser, rules).map { it.destinationId })
    }

    @Test
    fun continueRuleLetsTheNextRuleMatch() {
        val rules =
            listOf(
                rule("first", 1, Condition.KindIs(ContentKind.IMAGE), continueEvaluation = true),
                rule("second", 2, Condition.EntryPointIs(EntryPoint.SHARE)),
                rule("third", 3, Condition.KindIs(ContentKind.IMAGE)),
            )
        assertEquals(
            listOf("dest-first", "dest-second"),
            RuleEngine.evaluate(imageFromBrowser, rules).map { it.destinationId },
        )
    }

    @Test
    fun disabledAndInvalidRulesAreSkipped() {
        val rules =
            listOf(
                rule("off", 1, Condition.KindIs(ContentKind.IMAGE), enabled = false),
                rule("broken", 2, Condition.KindIs(ContentKind.IMAGE), invalidReason = "unknown kind"),
                rule("on", 3, Condition.KindIs(ContentKind.IMAGE)),
            )
        assertEquals(listOf("dest-on"), RuleEngine.evaluate(imageFromBrowser, rules).map { it.destinationId })
    }

    @Test
    fun ruleWithoutConditionsNeverMatches() {
        assertTrue(RuleEngine.evaluate(imageFromBrowser, listOf(rule("empty", 1))).isEmpty())
    }

    @Test
    fun sendModeDecidesBetweenPendingAndAwaitingConfirmation() {
        val rules =
            listOf(
                rule("auto", 1, Condition.KindIs(ContentKind.IMAGE), continueEvaluation = true),
                rule("confirm", 2, Condition.KindIs(ContentKind.IMAGE), sendMode = SendMode.CONFIRM),
            )
        val decisions = RuleEngine.evaluate(imageFromBrowser, rules)
        assertEquals(listOf(SendMode.AUTO, SendMode.CONFIRM), decisions.map { it.sendMode })
        assertEquals(listOf("auto", "confirm"), decisions.map { it.ruleId })
    }
}
