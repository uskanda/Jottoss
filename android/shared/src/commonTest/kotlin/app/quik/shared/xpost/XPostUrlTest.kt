package app.quik.shared.xpost

import kotlin.test.Test
import kotlin.test.assertEquals

class XPostUrlTest {
    @Test
    fun postUrlsOfXAndTwitterGiveTheirIds() {
        assertEquals(listOf("123"), xPostIds("https://x.com/someone/status/123"))
        assertEquals(listOf("123"), xPostIds("https://twitter.com/someone/status/123?s=20"))
        assertEquals(listOf("123"), xPostIds("見て https://www.x.com/someone/status/123/photo/1 これ"))
        assertEquals(listOf("123"), xPostIds("https://mobile.twitter.com/someone/status/123"))
        assertEquals(listOf("123"), xPostIds("https://x.com/i/status/123"))
        assertEquals(listOf("123"), xPostIds("https://x.com/i/web/status/123"))
        assertEquals(listOf("123"), xPostIds("http://x.com/someone/status/123"))
    }

    @Test
    fun idsComeInOrderWithoutRepeats() {
        val body = "https://x.com/a/status/2 https://x.com/b/status/1\nhttps://twitter.com/a/status/2"

        assertEquals(listOf("2", "1"), xPostIds(body))
    }

    @Test
    fun otherUrlsGiveNothing() {
        listOf(
            "https://x.com/someone",
            "https://x.com/someone/status/abc",
            "https://x.com/someone/likes/123",
            "https://example.com/someone/status/123",
            "https://notx.com/someone/status/123",
            "https://x.com.example.org/someone/status/123",
            "https://x.com/someone/status/12345678901234567890",
            "x.com/someone/status/123",
            "",
        ).forEach { assertEquals(emptyList(), xPostIds(it), it) }
    }
}
