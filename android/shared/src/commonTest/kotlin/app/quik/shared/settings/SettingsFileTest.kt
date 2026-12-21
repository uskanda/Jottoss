package app.quik.shared.settings

import app.quik.shared.model.Condition
import app.quik.shared.model.ConditionCodec
import app.quik.shared.model.ContentKind
import app.quik.shared.model.DestinationConfig
import app.quik.shared.model.SendMode
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertTrue

class SettingsFileTest {
    private val destination =
        SettingsFile.DestinationEntry("d1", "画像の保存", DestinationConfig.Webhook("https://hooks.example.com/in", listOf("Authorization")))
    private val rule =
        SettingsFile.RuleEntry(
            id = "r1",
            name = "画像",
            enabled = true,
            priority = 1,
            conditionsJson = ConditionCodec.encode(listOf(Condition.KindIs(ContentKind.IMAGE))),
            destinationId = "d1",
            sendMode = SendMode.CONFIRM,
            continueEvaluation = true,
        )

    @Test
    fun exportCarriesTheVersionAndOnlyHeaderNames() {
        val text = SettingsFile.encode(SettingsFile.Content(listOf(destination), listOf(rule)))
        assertTrue("\"formatVersion\":1" in text.replace(" ", ""), text)
        assertTrue("Authorization" in text)
        assertFalse("Bearer" in text)
    }

    @Test
    fun exportedFileReadsBack() {
        val content = SettingsFile.Content(listOf(destination), listOf(rule))
        val parsed = assertIs<SettingsFile.Parsed.Ok>(SettingsFile.parse(SettingsFile.encode(content)))
        assertEquals(content, parsed.content)
    }

    @Test
    fun unknownVersionIsRejected() {
        val result = SettingsFile.parse("""{"formatVersion":2,"destinations":[],"rules":[]}""")
        assertEquals(SettingsFile.Parsed.UnsupportedVersion(2), result)
    }

    @Test
    fun textThatIsNotJsonIsRejected() {
        assertIs<SettingsFile.Parsed.Invalid>(SettingsFile.parse("not json"))
        assertIs<SettingsFile.Parsed.Invalid>(SettingsFile.parse("""{"formatVersion":1}"""))
    }

    @Test
    fun unknownConditionKindsSurviveTheRoundTrip() {
        val future = rule.copy(conditionsJson = """[{"type":"naturalLanguage","text":"食べ物の名前が並んでいる"}]""")
        val text = SettingsFile.encode(SettingsFile.Content(listOf(destination), listOf(future)))
        val parsed = assertIs<SettingsFile.Parsed.Ok>(SettingsFile.parse(text))
        assertTrue(
            "naturalLanguage" in
                parsed.content.rules
                    .single()
                    .conditionsJson,
        )
    }
}
