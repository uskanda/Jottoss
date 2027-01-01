package app.quik.shared.clip

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class ClipWatchTest {
    private val start = 1_000_000L

    private fun clip(
        timestamp: Long,
        hasText: Boolean = true,
        sensitive: Boolean = false,
    ) = ClipInfo(timestamp, hasText, sensitive)

    @Test
    fun urlsAreTakenOutOfTheCopiedText() {
        assertEquals(listOf("https://example.com/a?b=1#c"), urlsIn("https://example.com/a?b=1#c"))
        assertEquals(
            listOf("https://example.com/a", "http://example.org/"),
            urlsIn("記事 https://example.com/a と\nhttp://example.org/ を読む"),
        )
        assertEquals(emptyList(), urlsIn("買い物のメモ"))
        assertEquals(emptyList(), urlsIn("ftp://example.com/a mailto:a@example.com example.com"))
        assertEquals(emptyList(), urlsIn("https://"))
    }

    @Test
    fun whatFollowsAUrlInASentenceIsLeftOut() {
        assertEquals(listOf("https://example.com/a"), urlsIn("See https://example.com/a."))
        assertEquals(listOf("https://example.com/a"), urlsIn("(https://example.com/a)"))
        assertEquals(listOf("https://example.com/a"), urlsIn("これhttps://example.com/aです。"))
        assertEquals(listOf("https://ja.wikipedia.org/wiki/A_(B)"), urlsIn("https://ja.wikipedia.org/wiki/A_(B)"))
    }

    @Test
    fun theSameUrlInOneCopyIsTakenOnce() {
        assertEquals(listOf("https://example.com/a"), urlsIn("https://example.com/a https://example.com/a"))
    }

    @Test
    fun aNewCopyIsReadOnce() {
        val watch = ClipWatch(since = start)
        assertTrue(watch.admits(clip(start + 10)))
        assertFalse(watch.admits(clip(start + 10)))
        assertTrue(watch.admits(clip(start + 20)))
    }

    @Test
    fun whatWasCopiedBeforeTheWatchStartedIsNotRead() {
        val watch = ClipWatch(since = start)
        assertFalse(watch.admits(clip(start - 1)))
        assertFalse(watch.admits(clip(0)))
    }

    @Test
    fun aSensitiveCopyIsNotRead() {
        val watch = ClipWatch(since = start)
        assertFalse(watch.admits(clip(start + 10, sensitive = true)))
        // The next copy is read as usual.
        assertTrue(watch.admits(clip(start + 20)))
    }

    @Test
    fun aCopyWithoutTextIsNotRead() {
        val watch = ClipWatch(since = start)
        assertFalse(watch.admits(clip(start + 10, hasText = false)))
    }

    @Test
    fun aUrlCopiedAgainRightAwayIsSentOnce() {
        val watch = ClipWatch(since = start)
        assertEquals(listOf("https://example.com/a"), watch.urlsToSend("https://example.com/a", now = start + 100))
        assertEquals(emptyList(), watch.urlsToSend("https://example.com/a", now = start + 2_000))
        assertEquals(
            listOf("https://example.com/b"),
            watch.urlsToSend("https://example.com/a https://example.com/b", now = start + 3_000),
        )
    }

    @Test
    fun aUrlCopiedAgainLaterIsSentAgain() {
        val watch = ClipWatch(since = start)
        watch.urlsToSend("https://example.com/a", now = start)
        assertEquals(listOf("https://example.com/a"), watch.urlsToSend("https://example.com/a", now = start + 61_000))
    }

    @Test
    fun labelsAndToastsOfACopyAreRecognized() {
        assertTrue(readsLikeCopy("コピー"))
        assertTrue(readsLikeCopy("リンクをコピー"))
        assertTrue(readsLikeCopy("クリップボードにコピーしました"))
        assertTrue(readsLikeCopy("Copy link"))
        assertTrue(readsLikeCopy("Copied to clipboard"))
        assertFalse(readsLikeCopy("Copyright 2027"))
        assertFalse(readsLikeCopy("コピーライト"))
        assertFalse(readsLikeCopy("保存"))
        assertFalse(readsLikeCopy(""))
    }
}
