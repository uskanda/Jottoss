package app.quik.shared.task

import app.quik.shared.data.toTask
import app.quik.shared.db.QuikDatabase
import app.quik.shared.sync.ApiException
import app.quik.shared.sync.ApiFailure
import app.quik.shared.sync.AttachmentDto
import app.quik.shared.sync.JottossApi
import app.quik.shared.sync.MemoDto
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

data class SearchState(
    /** The word [hits] belong to. */
    val query: String = "",
    /** Null before the first search. */
    val hits: List<SearchHit>? = null,
    /** True when the hits come from the copy on the device, because the server could not be reached. */
    val fromDevice: Boolean = false,
    val loading: Boolean = false,
    val failure: ApiException? = null,
)

/**
 * One word over memos and tasks in every state (docs/android.md, "探す"). The server searches everything; while it
 * cannot be reached, the copy on the device is searched instead: the memos, and the active tasks.
 */
class SearchStore(
    private val api: () -> JottossApi?,
    private val db: QuikDatabase,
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
            val server = api() ?: throw ApiException(ApiFailure.NOT_CONFIGURED, "サーバーを設定していません。")
            mutable.value = SearchState(query, server.search(query).hits())
        } catch (e: ApiException) {
            mutable.value = SearchState(query, onDevice(query), fromDevice = true, failure = e)
        } finally {
            mutable.update { it.copy(loading = false) }
        }
    }

    private suspend fun onDevice(query: String): List<SearchHit> {
        val memos =
            db.memoDao().search(query, LIMIT).map { details ->
                val m = details.memo
                MemoDto(
                    id = m.id,
                    body = m.body,
                    createdAt = m.createdAt,
                    updatedAt = m.updatedAt,
                    entryPoint = m.entryPoint,
                    sourceApp = m.sourceApp,
                    evaluated = true,
                    archivedAt = m.archivedAt,
                    attachments = details.attachments.map { AttachmentDto(it.id, it.mimeType, it.fileName, it.sizeBytes, it.remote) },
                )
            }
        val tasks = db.taskDao().search(query, LIMIT).map { it.toTask() }
        return SearchAnswer(tasks, memos).hits()
    }

    fun forget() {
        mutable.value = SearchState()
    }

    private companion object {
        const val LIMIT = 50
    }
}
