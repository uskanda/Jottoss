package app.quik.shared.task

import app.quik.shared.sync.BlobFile
import app.quik.shared.sync.SyncSettings
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.Serializable

@Serializable
data class SavedToday(
    val list: TaskList,
    val savedAt: Long,
)

@Serializable
data class SavedSearch(
    val query: String,
    val answer: SearchAnswer,
    val savedAt: Long,
)

/**
 * The last lists read from the server, shown while it cannot be reached. Tasks are not synced into the device's
 * database (docs/android.md, "タスク"); this copy is only for reading. It answers only for the server it came from.
 */
class TaskCache(
    private val file: BlobFile,
    private val settings: () -> SyncSettings?,
) {
    @Serializable
    private data class Content(
        val serverUrl: String,
        val today: SavedToday? = null,
        val search: SavedSearch? = null,
    )

    private val lock = Mutex()

    suspend fun today(): SavedToday? = lock.withLock { load()?.today }

    suspend fun search(): SavedSearch? = lock.withLock { load()?.search }

    suspend fun save(today: SavedToday) = update { it.copy(today = today) }

    suspend fun save(search: SavedSearch) = update { it.copy(search = search) }

    suspend fun clear() = lock.withLock { file.delete() }

    private suspend fun update(change: (Content) -> Content) =
        lock.withLock {
            val server = settings()?.serverUrl ?: return@withLock
            file.write(TaskJson.encodeToString(Content.serializer(), change(load() ?: Content(server))).encodeToByteArray())
        }

    private fun load(): Content? {
        val server = settings()?.serverUrl ?: return null
        val data = file.read() ?: return null
        return runCatching { TaskJson.decodeFromString(Content.serializer(), data.decodeToString()) }
            .getOrNull()
            ?.takeIf { it.serverUrl == server }
    }
}
