package app.quik.shared.library

import app.quik.shared.sync.ApiException
import app.quik.shared.sync.ApiFailure
import app.quik.shared.sync.HttpJottossApi
import app.quik.shared.sync.SyncSettings
import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.client.plugins.HttpTimeout
import io.ktor.client.request.HttpRequestData
import io.ktor.http.HttpStatusCode
import io.ktor.http.headersOf
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class LibraryTest {
    private val requests = mutableListOf<HttpRequestData>()

    private fun http(body: String) =
        HttpJottossApi(
            HttpClient(
                MockEngine { request ->
                    requests += request
                    respond(body, HttpStatusCode.OK, headersOf("Content-Type", "application/json"))
                },
            ) {
                followRedirects = false
                install(HttpTimeout)
            },
        ) { SyncSettings("https://jottoss.example.com", "id", "secret") }

    @Test
    fun theListsAskWithTheWordAndCursorAndReadTheServersShape() =
        runTest {
            val page =
                http(
                    """{"media":[{"id":"m1","file":{"kind":"video","mimeType":"video/mp4","fileName":"a.mp4","sizeBytes":3},
                    "thumbnail":{"mimeType":"image/jpeg","sizeBytes":1},"sourceUrl":null,"pageUrl":"https://x.com/a/status/1",
                    "title":"","note":"猫の動画","tags":["猫"],"llmTags":[],"sourceMemoId":null,"createdAt":5,"updatedAt":6}],
                    "nextCursor":"c2"}""",
                ).media("猫", "c1")

            assertEquals("https://jottoss.example.com/api/media?q=%E7%8C%AB&cursor=c1", requests.single().url.toString())
            assertEquals("c2", page.nextCursor)
            val item = page.media.single().item()
            assertEquals("猫の動画", item.title)
            assertEquals("動画 ・ x.com", item.detail)
            assertEquals("https://x.com/a/status/1", item.url)
            assertTrue(item.hasThumbnail)
        }

    @Test
    fun aBookmarkWithoutTitleShowsItsUrlAndHost() {
        val item = BookmarkDto("b1", "https://www.example.com/page?x=1", createdAt = 1).item()

        assertEquals("https://www.example.com/page?x=1", item.title)
        assertEquals("example.com", item.detail)
    }

    @Test
    fun theThumbnailPathFollowsTheKind() =
        runTest {
            http("").thumbnail(LibraryKind.BOOKMARKS, "b 1")

            assertEquals("https://jottoss.example.com/api/bookmarks/b%201/thumbnail", requests.single().url.toString())
        }

    @Test
    fun morePagesAddToTheListAndAnotherKindStartsOver() =
        runTest {
            val api = FakeLibrary()
            val store = LibraryStore { api }

            store.load(LibraryKind.MEDIA, "")
            store.more()
            assertEquals(
                listOf("m1", "m2"),
                store.state.value.items
                    ?.map { it.id },
            )
            assertNull(store.state.value.nextCursor)

            store.load(LibraryKind.BOOKMARKS, "")
            assertEquals(
                listOf("b1"),
                store.state.value.items
                    ?.map { it.id },
            )
        }

    @Test
    fun offlineKeepsWhatWasShownAndSaysWhy() =
        runTest {
            val api = FakeLibrary()
            val store = LibraryStore { api }
            store.load(LibraryKind.MEDIA, "")

            api.failure = ApiFailure.OFFLINE
            store.load(LibraryKind.MEDIA, "", refresh = true)

            assertEquals(
                listOf("m1"),
                store.state.value.items
                    ?.map { it.id },
            )
            assertEquals(
                ApiFailure.OFFLINE,
                store.state.value.failure
                    ?.failure,
            )
            assertEquals(false, store.state.value.loading)
        }

    @Test
    fun comingBackKeepsTheLoadedPagesAndRetryAsksForTheFailedPage() =
        runTest {
            val api = FakeLibrary()
            val store = LibraryStore { api }
            store.load(LibraryKind.MEDIA, "")

            api.failure = ApiFailure.OFFLINE
            store.more()
            assertEquals(
                ApiFailure.OFFLINE,
                store.state.value.failure
                    ?.failure,
            )

            api.failure = null
            store.retry()
            assertEquals(
                listOf("m1", "m2"),
                store.state.value.items
                    ?.map { it.id },
            )

            val asked = api.calls
            store.load(LibraryKind.MEDIA, "")
            assertEquals(
                listOf("m1", "m2"),
                store.state.value.items
                    ?.map { it.id },
            )
            assertEquals(asked, api.calls)
        }

    @Test
    fun theThumbnailCacheKeepsTheMostRecentlyUsedWithinItsSize() {
        val cache = ThumbnailCache(maxBytes = 40)
        cache.put("a", ByteArray(10))
        cache.put("b", ByteArray(10))
        cache.put("c", ByteArray(10))
        cache["a"]
        cache.put("d", ByteArray(10))
        cache.put("e", ByteArray(10))

        assertNull(cache["b"])
        assertTrue(cache["a"] != null)
        assertEquals(40, cache.size)

        cache.put("big", ByteArray(11))
        assertNull(cache["big"])
    }

    @Test
    fun withoutAServerItSaysSo() =
        runTest {
            val store = LibraryStore { null }
            store.load(LibraryKind.MEDIA, "")

            assertEquals(
                ApiFailure.NOT_CONFIGURED,
                store.state.value.failure
                    ?.failure,
            )
        }

    private class FakeLibrary : LibraryApi {
        var failure: ApiFailure? = null
        var calls = 0

        private fun enter() {
            calls++
            failure?.let { throw ApiException(it, "失敗") }
        }

        override suspend fun media(
            query: String?,
            cursor: String?,
        ): MediaPage {
            enter()
            return if (cursor == null) {
                MediaPage(listOf(MediaDto("m1", createdAt = 2)), nextCursor = "next")
            } else {
                MediaPage(listOf(MediaDto("m2", createdAt = 1)))
            }
        }

        override suspend fun bookmarks(
            query: String?,
            cursor: String?,
        ): BookmarkPage {
            enter()
            return BookmarkPage(listOf(BookmarkDto("b1", "https://example.com", createdAt = 1)))
        }

        override suspend fun thumbnail(
            kind: LibraryKind,
            id: String,
        ) = ByteArray(0)
    }
}
