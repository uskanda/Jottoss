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
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.yield
import kotlin.test.Test
import kotlin.test.assertEquals

/** The order of the library lists (docs/android.md, "ライブラリ"; `sort` in plans/media-bookmarks/api.md). */
class LibrarySortTest {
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

    private fun ids(store: LibraryStore) =
        store.state.value.items
            ?.map { it.id }

    @Test
    fun theListsAskForTheChosenOrderAndLeaveOutTheNewestFirst() =
        runTest {
            val media = http("""{"media":[],"nextCursor":null}""")
            media.media("猫", "c1", LibrarySort.TITLE)
            media.media(null, null, LibrarySort.NEWEST)
            val bookmarks = http("""{"bookmarks":[],"nextCursor":null}""")
            bookmarks.bookmarks(null, null, LibrarySort.OLDEST)
            bookmarks.bookmarks("a", "c2", LibrarySort.TITLE)

            assertEquals(
                listOf(
                    "https://jottoss.example.com/api/media?q=%E7%8C%AB&sort=title&cursor=c1",
                    "https://jottoss.example.com/api/media",
                    "https://jottoss.example.com/api/bookmarks?sort=oldest",
                    "https://jottoss.example.com/api/bookmarks?q=a&sort=title&cursor=c2",
                ),
                requests.map { it.url.toString() },
            )
        }

    @Test
    fun anotherOrderStartsOverAndMorePagesKeepIt() =
        runTest {
            val api = SortedLibrary()
            val store = LibraryStore { api }

            store.load(LibraryKind.MEDIA, "")
            store.more()
            assertEquals(listOf("newest-1", "newest-2"), ids(store))
            assertEquals(LibrarySort.NEWEST, store.state.value.sort)

            store.load(LibraryKind.MEDIA, "", LibrarySort.OLDEST)
            assertEquals(listOf("oldest-1"), ids(store))
            assertEquals(LibrarySort.OLDEST, store.state.value.sort)
            store.more()
            assertEquals(listOf("oldest-1", "oldest-2"), ids(store))

            // The other kind is read in the order that was chosen.
            store.load(LibraryKind.BOOKMARKS, "", LibrarySort.OLDEST)
            assertEquals(listOf("oldest-b1"), ids(store))
            assertEquals(
                listOf(
                    "media NEWEST first",
                    "media NEWEST newest-next",
                    "media OLDEST first",
                    "media OLDEST oldest-next",
                    "bookmarks OLDEST first",
                ),
                api.asked,
            )
        }

    @Test
    fun comingBackInTheSameOrderKeepsTheListAndRetryKeepsTheOrder() =
        runTest {
            val api = SortedLibrary()
            val store = LibraryStore { api }
            store.load(LibraryKind.MEDIA, "", LibrarySort.TITLE)
            store.load(LibraryKind.MEDIA, "", LibrarySort.TITLE)
            assertEquals(listOf("media TITLE first"), api.asked)

            // A next page that failed is asked for again in the same order.
            api.failure = ApiFailure.OFFLINE
            store.more()
            api.failure = null
            store.retry()
            assertEquals(listOf("title-1", "title-2"), ids(store))
            assertEquals("media TITLE title-next", api.asked.last())

            // So is the whole list.
            api.failure = ApiFailure.OFFLINE
            store.load(LibraryKind.MEDIA, "", LibrarySort.TITLE, refresh = true)
            api.failure = null
            store.retry()
            assertEquals("media TITLE first", api.asked.last())
            assertEquals(listOf("title-1"), ids(store))
            assertEquals(LibrarySort.TITLE, store.state.value.sort)
        }

    @Test
    fun aLateAnswerForAnotherOrderIsDropped() =
        runTest {
            val api = SortedLibrary()
            val store = LibraryStore { api }
            val gate = CompletableDeferred<Unit>()
            api.gate = gate
            val newest = launch { store.load(LibraryKind.MEDIA, "") }
            // Lets the first ask reach the server and wait there.
            yield()
            assertEquals(listOf("media NEWEST first"), api.asked)

            api.gate = null
            store.load(LibraryKind.MEDIA, "", LibrarySort.OLDEST)
            gate.complete(Unit)
            newest.join()

            assertEquals(listOf("oldest-1"), ids(store))
            assertEquals(LibrarySort.OLDEST, store.state.value.sort)
            assertEquals(false, store.state.value.loading)
        }

    /** Answers with ids that name the order and the page, so that a test can tell which ask a list came from. */
    private class SortedLibrary : LibraryApi {
        val asked = mutableListOf<String>()
        var failure: ApiFailure? = null

        /** While set, an ask waits here after it is counted. */
        var gate: CompletableDeferred<Unit>? = null

        private suspend fun enter(what: String) {
            asked += what
            gate?.await()
            failure?.let { throw ApiException(it, "失敗") }
        }

        override suspend fun media(
            query: String?,
            cursor: String?,
        ): MediaPage = media(query, cursor, LibrarySort.NEWEST)

        override suspend fun media(
            query: String?,
            cursor: String?,
            sort: LibrarySort,
        ): MediaPage {
            enter("media $sort ${cursor ?: "first"}")
            val order = sort.name.lowercase()
            return if (cursor == null) {
                MediaPage(listOf(MediaDto("$order-1", createdAt = 2)), nextCursor = "$order-next")
            } else {
                MediaPage(listOf(MediaDto("$order-2", createdAt = 1)))
            }
        }

        override suspend fun bookmarks(
            query: String?,
            cursor: String?,
        ): BookmarkPage = bookmarks(query, cursor, LibrarySort.NEWEST)

        override suspend fun bookmarks(
            query: String?,
            cursor: String?,
            sort: LibrarySort,
        ): BookmarkPage {
            enter("bookmarks $sort ${cursor ?: "first"}")
            return BookmarkPage(listOf(BookmarkDto("${sort.name.lowercase()}-b1", "https://example.com", createdAt = 1)))
        }

        override suspend fun thumbnail(
            kind: LibraryKind,
            id: String,
        ) = ByteArray(0)
    }
}
