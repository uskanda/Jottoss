package app.quik.shared.library

import app.quik.shared.sync.ApiException
import app.quik.shared.sync.ApiFailure
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.serialization.Serializable

/** The media and bookmarks on the server (`src/library-contract.ts`). Only the fields the app shows. */
@Serializable
data class Thumbnail(
    val mimeType: String,
)

@Serializable
data class MediaFile(
    val kind: String,
    val mimeType: String,
    val fileName: String,
)

@Serializable
data class MediaDto(
    val id: String,
    val file: MediaFile? = null,
    val thumbnail: Thumbnail? = null,
    val sourceUrl: String? = null,
    val pageUrl: String? = null,
    val title: String = "",
    val note: String = "",
    val tags: List<String> = emptyList(),
    val createdAt: Long,
)

@Serializable
data class BookmarkDto(
    val id: String,
    val url: String,
    val title: String = "",
    val summary: String = "",
    val thumbnail: Thumbnail? = null,
    val tags: List<String> = emptyList(),
    val createdAt: Long,
)

@Serializable
data class MediaPage(
    val media: List<MediaDto>,
    val nextCursor: String? = null,
)

@Serializable
data class BookmarkPage(
    val bookmarks: List<BookmarkDto>,
    val nextCursor: String? = null,
)

/** The two kinds the ライブラリ tab shows. [path] is the API's and the PWA's path. */
enum class LibraryKind(
    val label: String,
    val path: String,
) {
    MEDIA("メディア", "/media"),
    BOOKMARKS("ブックマーク", "/bookmarks"),
}

/** One row of the list, the same for both kinds. */
data class LibraryItem(
    val kind: LibraryKind,
    val id: String,
    val title: String,
    /** The second line: the site, or the file's kind. */
    val detail: String,
    val hasThumbnail: Boolean,
    /** The page to open in the browser, if there is one. */
    val url: String?,
    val tags: List<String>,
    val createdAt: Long,
)

/** The library API of the server. Media and bookmarks live only there (docs/android.md, "ライブラリ"). */
interface LibraryApi {
    suspend fun media(
        query: String?,
        cursor: String?,
    ): MediaPage

    suspend fun bookmarks(
        query: String?,
        cursor: String?,
    ): BookmarkPage

    suspend fun thumbnail(
        kind: LibraryKind,
        id: String,
    ): ByteArray
}

data class LibraryState(
    val kind: LibraryKind = LibraryKind.MEDIA,
    val query: String = "",
    /** Null before the first answer for [kind] and [query]. */
    val items: List<LibraryItem>? = null,
    val nextCursor: String? = null,
    val loading: Boolean = false,
    val failure: ApiException? = null,
)

/** Reads the library from the server. Nothing is kept on the device but the thumbnails seen in this run. */
class LibraryStore(
    private val api: () -> LibraryApi?,
) {
    private val mutable = MutableStateFlow(LibraryState())
    val state: StateFlow<LibraryState> = mutable.asStateFlow()
    private val thumbnails = ThumbnailCache()

    /** The cursor of a next page that failed to load, so that retrying asks for it again. */
    private var failedCursor: String? = null

    /**
     * Reads the first page of [kind] for [query]. The list already shown for them is kept, with the pages added by [more],
     * unless [refresh] asks to read it again. Cancelling it drops the answer, so the last ask wins.
     */
    suspend fun load(
        kind: LibraryKind,
        query: String,
        refresh: Boolean = false,
    ) {
        val word = query.trim()
        val current = mutable.value
        val same = current.kind == kind && current.query == word
        if (same && !refresh && current.items != null) {
            if (current.failure == null) return
            // Only a next page failed: what is shown stays, and that page is asked for again.
            if (failedCursor != null && current.nextCursor == failedCursor) return more()
        }
        failedCursor = null
        mutable.value =
            LibraryState(kind, word, items = current.items.takeIf { same }, nextCursor = current.nextCursor.takeIf { same }, loading = true)
        read(kind, word, cursor = null)
    }

    /** Asks again for what failed: the next page if that was it, else the whole list. */
    suspend fun retry() {
        val current = mutable.value
        if (failedCursor != null && current.nextCursor == failedCursor) more() else load(current.kind, current.query, refresh = true)
    }

    /** Reads the next page, after the items already shown. */
    suspend fun more() {
        val current = mutable.value
        val cursor = current.nextCursor ?: return
        if (current.loading) return
        failedCursor = null
        mutable.update { it.copy(loading = true, failure = null) }
        read(current.kind, current.query, cursor)
    }

    private suspend fun read(
        kind: LibraryKind,
        query: String,
        cursor: String?,
    ) {
        try {
            val server = api() ?: throw ApiException(ApiFailure.NOT_CONFIGURED, "サーバーを設定していません。")
            val ask = query.ifEmpty { null }
            val (items, next) =
                when (kind) {
                    LibraryKind.MEDIA -> server.media(ask, cursor).let { page -> page.media.map { it.item() } to page.nextCursor }
                    LibraryKind.BOOKMARKS ->
                        server.bookmarks(ask, cursor).let { page ->
                            page.bookmarks.map { it.item() } to page.nextCursor
                        }
                }
            mutable.update {
                if (it.kind != kind || it.query != query) return@update it
                val before = if (cursor == null) emptyList() else it.items.orEmpty()
                it.copy(
                    items =
                        before +
                            items.filter { item ->
                                before.none { b -> b.id == item.id }
                            },
                    nextCursor = next,
                    loading = false,
                    failure = null,
                )
            }
        } catch (e: ApiException) {
            if (cursor != null) failedCursor = cursor
            mutable.update { if (it.kind != kind || it.query != query) it else it.copy(loading = false, failure = e) }
        } catch (e: CancellationException) {
            // Another kind or word took over, or the screen closed: the next ask must not wait for this one.
            mutable.update { if (it.kind != kind || it.query != query) it else it.copy(loading = false) }
            throw e
        }
    }

    /** The thumbnail's bytes, or null when it cannot be read now. */
    suspend fun thumbnail(item: LibraryItem): ByteArray? {
        if (!item.hasThumbnail) return null
        val key = "${item.kind}/${item.id}"
        thumbnails[key]?.let { return it }
        val server = api() ?: return null
        return try {
            server.thumbnail(item.kind, item.id).also { thumbnails.put(key, it) }
        } catch (_: ApiException) {
            null
        }
    }
}

/**
 * The thumbnails seen in this run, the most recently used kept up to [maxBytes] in all. The server allows 5MB each, so an
 * unbounded map could take the whole heap.
 */
internal class ThumbnailCache(
    private val maxBytes: Int = 16 * 1024 * 1024,
) {
    private val entries = LinkedHashMap<String, ByteArray>()
    private var total = 0

    operator fun get(key: String): ByteArray? {
        val bytes = entries.remove(key) ?: return null
        entries[key] = bytes
        return bytes
    }

    fun put(
        key: String,
        bytes: ByteArray,
    ) {
        entries.remove(key)?.let { total -= it.size }
        // One that takes more than a quarter is not kept; it would push out the rest.
        if (bytes.size > maxBytes / 4) return
        entries[key] = bytes
        total += bytes.size
        val keys = entries.keys.iterator()
        while (total > maxBytes && keys.hasNext()) {
            val oldest = keys.next()
            if (oldest == key) continue
            total -= entries.getValue(oldest).size
            keys.remove()
        }
    }

    val size: Int get() = total
}

internal fun MediaDto.item() =
    LibraryItem(
        kind = LibraryKind.MEDIA,
        id = id,
        title = title.ifBlank { note.lineSequence().firstOrNull { it.isNotBlank() }?.trim() ?: file?.fileName ?: "（題名なし）" },
        detail =
            listOfNotNull(
                if (file?.kind ==
                    "video"
                ) {
                    "動画"
                } else if (file != null) {
                    "画像"
                } else {
                    "実体なし"
                },
                host(pageUrl ?: sourceUrl),
            ).joinToString(" ・ "),
        hasThumbnail = thumbnail != null,
        url = pageUrl ?: sourceUrl,
        tags = tags,
        createdAt = createdAt,
    )

internal fun BookmarkDto.item() =
    LibraryItem(
        kind = LibraryKind.BOOKMARKS,
        id = id,
        title = title.ifBlank { url },
        detail = host(url) ?: url,
        hasThumbnail = thumbnail != null,
        url = url,
        tags = tags,
        createdAt = createdAt,
    )

/** The host of [url] without `www.`, for the second line. */
internal fun host(url: String?): String? =
    url
        ?.substringAfter("://", "")
        ?.substringBefore('/')
        ?.substringBefore('?')
        ?.removePrefix("www.")
        ?.ifBlank { null }
