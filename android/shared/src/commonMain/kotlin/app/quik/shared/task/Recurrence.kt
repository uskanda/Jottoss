package app.quik.shared.task

import kotlinx.datetime.LocalDate
import kotlinx.datetime.TimeZone
import kotlinx.datetime.isoDayNumber
import kotlinx.datetime.number
import kotlinx.datetime.toLocalDateTime
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlin.time.Instant

@Serializable
enum class RepeatUnit {
    @SerialName("day")
    DAY,

    @SerialName("week")
    WEEK,

    @SerialName("month")
    MONTH,

    @SerialName("year")
    YEAR,
}

/** What the interval is counted from: the anchor date, or the day the task was done. */
@Serializable
enum class RepeatBasis {
    @SerialName("schedule")
    SCHEDULE,

    @SerialName("completion")
    COMPLETION,
}

/** Which of the two dates each occurrence gets. */
@Serializable
enum class TaskDateField {
    @SerialName("hard_due")
    HARD_DUE,

    @SerialName("soft_target")
    SOFT_TARGET,
}

/**
 * How a task repeats, as the server takes and answers it (`src/domain/recurrence.ts`). The server fills in what is left
 * null and works out every date; the app never does.
 */
@Serializable
data class Recurrence(
    val unit: RepeatUnit,
    val interval: Int = 1,
    val basis: RepeatBasis = RepeatBasis.SCHEDULE,
    /** Monday is 1, Sunday is 7. */
    val weekdays: List<Int>? = null,
    val month: Int? = null,
    val day: Int? = null,
    val anchor: String? = null,
    val until: String? = null,
    /** How many days before its date an occurrence comes into 今やる. */
    @SerialName("lead_days") val leadDays: Int = 0,
    @SerialName("date_field") val dateField: TaskDateField? = null,
)

enum class RepeatKind(
    val label: String,
) {
    NONE("しない"),
    DAILY("毎日"),
    WORKDAYS("平日（月〜金）"),
    WEEKLY("毎週（曜日を選ぶ）"),
    MONTHLY("毎月（日を選ぶ）"),
    YEARLY("毎年（月日を選ぶ）"),
    INTERVAL("一定の間隔（基準日から）"),
    COMPLETION("一定の間隔（完了した日から）"),
}

val WEEKDAY_NAMES = listOf("月", "火", "水", "木", "金", "土", "日")
private val WORKDAYS = listOf(1, 2, 3, 4, 5)
private const val MAX_INTERVAL = 999

/** The fields of the edit screen. They hold a value for every kind, so changing the kind and back loses nothing. */
data class RepeatForm(
    val kind: RepeatKind,
    val interval: String,
    val unit: RepeatUnit,
    val weekdays: Set<Int>,
    val month: Int,
    val day: Int,
    val anchor: String?,
    val until: String?,
    val leadDays: Int,
    val field: TaskDateField,
    /**
     * The rule the form was made from. Its month and day go back unchanged while the unit and anchor stay, so that a
     * rule for the 31st is not lost to an anchor in a shorter month.
     */
    val origin: Recurrence? = null,
) {
    /**
     * Why the form cannot be saved, for the user; null when it can. A rule the server refuses would hold back every
     * later change to the task, so what can be known here is checked here. [first] is the date of the first
     * occurrence, or today when the server picks it.
     */
    fun problem(first: String): String? =
        when {
            kind == RepeatKind.NONE -> null
            kind == RepeatKind.YEARLY && day > longestMonth(month) -> "${month}月${day}日という日はありません。"
            until != null && until < first -> "終了日は、最初の回の日付（$first）以降にしてください。"
            kind == RepeatKind.WEEKLY && weekdays.isEmpty() -> "繰り返す曜日を選んでください。"
            (kind == RepeatKind.INTERVAL || kind == RepeatKind.COMPLETION) && (interval.toIntOrNull() ?: 0) !in 1..MAX_INTERVAL ->
                "間隔は1から${MAX_INTERVAL}の数で入れてください。"
            else -> null
        }

    /** The rule to send; null when the task does not repeat. Call it only when there is no [problem]. */
    fun rule(): Recurrence? {
        val base = Recurrence(unit, until = until, leadDays = leadDays, dateField = field)
        return when (kind) {
            RepeatKind.NONE -> null
            RepeatKind.DAILY -> base.copy(unit = RepeatUnit.DAY)
            RepeatKind.WORKDAYS -> base.copy(unit = RepeatUnit.WEEK, weekdays = WORKDAYS)
            RepeatKind.WEEKLY -> base.copy(unit = RepeatUnit.WEEK, weekdays = weekdays.sorted())
            RepeatKind.MONTHLY -> base.copy(unit = RepeatUnit.MONTH, day = day)
            RepeatKind.YEARLY -> base.copy(unit = RepeatUnit.YEAR, month = month, day = day)
            RepeatKind.COMPLETION -> base.copy(interval = count(), basis = RepeatBasis.COMPLETION)
            RepeatKind.INTERVAL -> {
                val kept =
                    origin?.takeIf {
                        it.basis == RepeatBasis.SCHEDULE && it.interval > 1 && it.unit == unit && it.anchor == anchor
                    }
                base.copy(
                    interval = count(),
                    anchor = anchor,
                    weekdays = weekdays.sorted().takeIf { unit == RepeatUnit.WEEK && it.isNotEmpty() },
                    month = kept?.month,
                    day = kept?.day,
                )
            }
        }
    }

    private fun count() = interval.toIntOrNull() ?: 1
}

/** The days of a month, 29 for February: a rule for that day falls on the 28th in other years. */
private fun longestMonth(month: Int): Int =
    when (month) {
        2 -> 29
        4, 6, 9, 11 -> 30
        else -> 31
    }

private fun Recurrence.kind(): RepeatKind =
    when {
        basis == RepeatBasis.COMPLETION -> RepeatKind.COMPLETION
        interval > 1 -> RepeatKind.INTERVAL
        unit == RepeatUnit.DAY -> RepeatKind.DAILY
        unit == RepeatUnit.WEEK -> if (weekdays == WORKDAYS) RepeatKind.WORKDAYS else RepeatKind.WEEKLY
        unit == RepeatUnit.MONTH -> RepeatKind.MONTHLY
        else -> RepeatKind.YEARLY
    }

/** The form for this task. A task that does not repeat starts from its date, or from [today] (`YYYY-MM-DD`). */
fun Task.repeatForm(today: String): RepeatForm {
    val rule = recurrence
    val start = LocalDate.parse(hardDue ?: softTarget ?: today)
    return RepeatForm(
        kind = rule?.kind() ?: RepeatKind.NONE,
        interval = (rule?.interval ?: 2).toString(),
        unit = rule?.unit ?: RepeatUnit.WEEK,
        weekdays = if (rule == null) setOf(start.dayOfWeek.isoDayNumber) else rule.weekdays.orEmpty().toSet(),
        month = rule?.month ?: start.month.number,
        day = rule?.day ?: start.day,
        anchor = rule?.anchor?.takeIf { rule.basis == RepeatBasis.SCHEDULE },
        until = rule?.until,
        leadDays = rule?.leadDays ?: 0,
        field = rule?.dateField ?: if (hardDue != null) TaskDateField.HARD_DUE else TaskDateField.SOFT_TARGET,
        origin = rule,
    )
}

/** The rule in short words, shown until the server answers with its own (`recurrenceLabel` in `src/domain/recurrence.ts`). */
fun Recurrence.label(): String {
    val every =
        interval.toString() +
            when (unit) {
                RepeatUnit.DAY -> "日"
                RepeatUnit.WEEK -> "週間"
                RepeatUnit.MONTH -> "か月"
                RepeatUnit.YEAR -> "年"
            }
    val days = weekdays.orEmpty().joinToString("・") { WEEKDAY_NAMES[it - 1] }
    val date = day?.let { if (unit == RepeatUnit.MONTH && it == 31) "末日" else "${it}日" }.orEmpty()
    val on =
        when (unit) {
            RepeatUnit.DAY -> ""
            RepeatUnit.WEEK -> if (days.isEmpty()) "" else "${days}曜"
            RepeatUnit.MONTH -> date
            RepeatUnit.YEAR -> month?.let { "${it}月$date" }.orEmpty()
        }
    val words =
        when {
            basis == RepeatBasis.COMPLETION -> "完了の${every}後"
            interval > 1 -> if (on.isEmpty()) "${every}ごと" else "${every}ごとの$on"
            unit == RepeatUnit.DAY || weekdays?.size == WEEKDAY_NAMES.size -> "毎日"
            unit == RepeatUnit.WEEK -> if (weekdays == WORKDAYS) "平日毎日" else "毎週 $on"
            unit == RepeatUnit.MONTH -> "毎月$on"
            else -> "毎年$on"
        }
    return words + until?.let { "（${it}まで）" }.orEmpty()
}

/** The day in Japan, `YYYY-MM-DD`, as the server counts days. */
fun tokyoDate(nowMillis: Long): String =
    Instant
        .fromEpochMilliseconds(nowMillis)
        .toLocalDateTime(TimeZone.of("Asia/Tokyo"))
        .date
        .toString()
