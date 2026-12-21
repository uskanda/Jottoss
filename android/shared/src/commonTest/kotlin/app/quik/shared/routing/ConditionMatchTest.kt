package app.quik.shared.routing

import app.quik.shared.model.Attachment
import app.quik.shared.model.Condition
import app.quik.shared.model.ContentKind
import app.quik.shared.model.EntryPoint
import kotlin.test.Test
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class ConditionMatchTest {
    private fun facts(
        body: String = "",
        entryPoint: EntryPoint = EntryPoint.APP,
        sourceApp: String? = null,
        mimeTypes: List<String> = emptyList(),
    ) = MemoFacts(
        body = body,
        entryPoint = entryPoint,
        sourceApp = sourceApp,
        attachments = mimeTypes.mapIndexed { i, mime -> Attachment("a$i", "m", "/p$i", mime, "f$i", 1) },
    )

    @Test
    fun kindMatchesImagePdfUrlAndText() {
        assertTrue(Condition.KindIs(ContentKind.IMAGE).matches(facts(mimeTypes = listOf("image/png"))))
        assertTrue(Condition.KindIs(ContentKind.PDF).matches(facts(mimeTypes = listOf("application/pdf"))))
        assertTrue(Condition.KindIs(ContentKind.URL).matches(facts(body = "https://example.com/a")))
        assertTrue(Condition.KindIs(ContentKind.TEXT).matches(facts(body = "買い物")))
        assertFalse(Condition.KindIs(ContentKind.IMAGE).matches(facts(body = "買い物")))
    }

    @Test
    fun entryPointAndSourceApp() {
        assertTrue(Condition.EntryPointIs(EntryPoint.SHARE).matches(facts(entryPoint = EntryPoint.SHARE)))
        assertFalse(Condition.EntryPointIs(EntryPoint.SHARE).matches(facts(entryPoint = EntryPoint.TILE)))
        assertTrue(Condition.EntryPointIs(EntryPoint.WEB).matches(facts(entryPoint = EntryPoint.WEB)))
        assertFalse(Condition.EntryPointIs(EntryPoint.WEB).matches(facts(entryPoint = EntryPoint.WIDGET)))
        assertTrue(Condition.SourceAppIs("com.example.photos").matches(facts(sourceApp = "com.example.photos")))
        assertFalse(Condition.SourceAppIs("com.example.photos").matches(facts(sourceApp = null)))
    }

    @Test
    fun keywordIgnoresCase() {
        assertTrue(Condition.KeywordContains("todo").matches(facts(body = "TODO: 牛乳を買う")))
        assertFalse(Condition.KeywordContains("献立").matches(facts(body = "買い物")))
    }

    @Test
    fun regexFindsAMatchAnywhereInTheBody() {
        assertTrue(Condition.RegexMatches("\\d+円").matches(facts(body = "ランチ 980円")))
        assertFalse(Condition.RegexMatches("^\\d+円$").matches(facts(body = "ランチ 980円")))
    }

    @Test
    fun urlDomainMatchesTheDomainAndItsSubdomains() {
        val condition = Condition.UrlDomainIs("example.com")
        assertTrue(condition.matches(facts(body = "https://news.example.com/a")))
        assertTrue(condition.matches(facts(body = "見て https://EXAMPLE.com")))
        assertTrue(condition.matches(facts(body = "http://user@example.com:8080/x?q=1")))
        assertFalse(condition.matches(facts(body = "https://notexample.com/a")))
        assertFalse(condition.matches(facts(body = "example.com を見る")))
    }
}
