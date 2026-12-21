package app.quik.shared.task

import app.quik.shared.inbox.Clock
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

data class SearchState(
    /** The word [hits] belong to; it differs from the one typed while an old result is shown. */
    val query: String = "",
    /** Null before the first search. */
    val hits: List<SearchHit>? = null,
    val readAt: Long? = null,
    val loading: Boolean = false,
    val failure: TaskException? = null,
)

/** One word over memos and tasks in every state (docs/android.md, "探す"). */
class SearchStore(
    private val api: TaskApi,
    private val cache: TaskCache,
    private val clock: Clock,
) {
    private val mutable = MutableStateFlow(SearchState())
    val state: StateFlow<SearchState> = mutable.asStateFlow()

    /** Cancelling this drops the answer, so the last word typed wins. A blank word empties the screen. */
    suspend fun search(text: String) {
        val query = text.trim()
        if (query.isEmpty()) {
            mutable.value = SearchState()
            return
        }
        mutable.update { it.copy(loading = true) }
        try {
            val answer = api.search(query)
            val now = clock.nowMillis()
            mutable.value = SearchState(query, answer.hits(), now)
            cache.save(SavedSearch(query, answer, now))
        } catch (e: TaskException) {
            // The last result, whichever word it was for, is better than nothing while the server is out of reach.
            val saved = cache.search().takeIf { e.failure == TaskFailure.OFFLINE }
            mutable.value = SearchState(saved?.query ?: query, saved?.answer?.hits(), saved?.savedAt, failure = e)
        } finally {
            mutable.update { it.copy(loading = false) }
        }
    }

    fun forget() {
        mutable.value = SearchState()
    }
}
