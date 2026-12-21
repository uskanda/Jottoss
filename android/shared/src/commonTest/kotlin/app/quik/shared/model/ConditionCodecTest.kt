package app.quik.shared.model

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class ConditionCodecTest {
    @Test
    fun everyDeterministicConditionRoundTrips() {
        val conditions =
            listOf(
                Condition.KindIs(ContentKind.IMAGE),
                Condition.EntryPointIs(EntryPoint.SHARE),
                Condition.SourceAppIs("com.example.browser"),
                Condition.KeywordContains("献立"),
                Condition.RegexMatches("^\\d+円$"),
                Condition.UrlDomainIs("example.com"),
            )
        val decoded = ConditionCodec.decode(ConditionCodec.encode(conditions))
        assertEquals(conditions, decoded.conditions)
        assertNull(decoded.invalidReason)
    }

    @Test
    fun unknownConditionKindMakesTheRuleInvalid() {
        val json = """[{"type":"kind","kind":"IMAGE"},{"type":"naturalLanguage","text":"食べ物の名前が並んでいる"}]"""
        val decoded = ConditionCodec.decode(json)
        assertTrue(decoded.conditions.isEmpty())
        val reason = assertNotNull(decoded.invalidReason)
        assertTrue("naturalLanguage" in reason, reason)
    }

    @Test
    fun brokenJsonMakesTheRuleInvalid() {
        val decoded = ConditionCodec.decode("not json")
        assertTrue(decoded.conditions.isEmpty())
        assertNotNull(decoded.invalidReason)
    }
}
