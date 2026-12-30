package app.quik.shared.task

import app.quik.shared.sync.MemoDto
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlin.random.Random
import kotlin.time.Instant

@Serializable
enum class TaskStatus {
    @SerialName("active")
    ACTIVE,

    @SerialName("dormant")
    DORMANT,

    @SerialName("someday")
    SOMEDAY,

    @SerialName("done")
    DONE,

    @SerialName("dropped")
    DROPPED,
}

/** A ToDo as the server answers it (`src/domain/task.ts`). Dates are `YYYY-MM-DD` in Japan time. */
@Serializable
data class Task(
    val id: String,
    val title: String,
    val memo: String? = null,
    val status: TaskStatus,
    /** The real deadline. */
    @SerialName("hard_due") val hardDue: String? = null,
    /** When the user would like it done. */
    @SerialName("soft_target") val softTarget: String? = null,
    val tags: List<String> = emptyList(),
    @SerialName("created_at") val createdAt: String,
    /** The memo it was made from with 「ToDoにする」, if any. */
    @SerialName("source_memo_id") val sourceMemoId: String? = null,
    /** How it repeats; null when it does not. */
    val recurrence: Recurrence? = null,
    /** The day it comes into 今やる: an occurrence's day, or the day the owner chose. Null when it is always there. */
    @SerialName("show_from") val showFrom: String? = null,
    /** The server's words for how it repeats, such as 「毎月19日」. */
    @SerialName("recurrence_label") val recurrenceLabel: String? = null,
)

/** What 今やる shows: the active tasks, how many are dormant, and the occurrences whose day has not come. */
@Serializable
data class TaskList(
    val tasks: List<Task>,
    @SerialName("dormant_count") val dormantCount: Int,
    val upcoming: List<Task> = emptyList(),
)

/** What one word finds, in the server's order. */
@Serializable
data class SearchAnswer(
    val tasks: List<Task>,
    val memos: List<MemoDto>,
)

/** The fields of the edit screen; a null clears the field. */
data class TaskEdit(
    val title: String,
    val memo: String?,
    val hardDue: String?,
    val softTarget: String?,
    val recurrence: Recurrence? = null,
    /** The day a task that does not repeat comes into 今やる. A repeating task takes its day from the rule. */
    val showFrom: String? = null,
)

internal val TaskJson =
    Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

/** One search result, whichever kind it is. */
sealed interface SearchHit {
    val createdAtMillis: Long

    data class OfTask(
        val task: Task,
    ) : SearchHit {
        override val createdAtMillis = runCatching { Instant.parse(task.createdAt).toEpochMilliseconds() }.getOrDefault(0)
    }

    data class OfMemo(
        val memo: MemoDto,
    ) : SearchHit {
        override val createdAtMillis = memo.createdAt
    }
}

/** Both kinds in one list, newest first. */
fun SearchAnswer.hits(): List<SearchHit> =
    (tasks.map { SearchHit.OfTask(it) } + memos.filter { it.deletedAt == null }.map { SearchHit.OfMemo(it) })
        .sortedByDescending { it.createdAtMillis }

private const val TITLE_MAX = 100

/**
 * Splits what the user wrote into a title and a memo, as the server does for a memo it turns into a task: the first
 * line is the title, and the whole text stays in the memo unless it says nothing more. Null for blank text.
 */
fun splitTaskText(text: String): Pair<String, String?>? {
    val whole = text.trim()
    val line = whole.lineSequence().map { it.trim() }.firstOrNull { it.isNotEmpty() } ?: return null
    val title = if (line.length > TITLE_MAX) line.take(TITLE_MAX) + "…" else line
    return title to whole.takeIf { it != title }
}

private const val CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
private const val TIME_CHARS = 10
private const val RANDOM_CHARS = 16

/** A ULID. The device chooses the id, so sending the same task again still makes one task. */
fun newTaskId(
    nowMillis: Long,
    random: Random = Random.Default,
): String {
    val time = CharArray(TIME_CHARS)
    var rest = nowMillis
    for (i in TIME_CHARS - 1 downTo 0) {
        time[i] = CROCKFORD[(rest % CROCKFORD.length).toInt()]
        rest /= CROCKFORD.length
    }
    return time.concatToString() + (1..RANDOM_CHARS).map { CROCKFORD[random.nextInt(CROCKFORD.length)] }.joinToString("")
}
