package app.quik.shared.text

import kotlinx.datetime.DateTimeUnit
import kotlinx.datetime.LocalDate
import kotlinx.datetime.TimeZone
import kotlinx.datetime.minus
import kotlinx.datetime.toLocalDateTime
import kotlin.time.Instant

/**
 * A time in the short Japanese form the lists use: 「今日 9:41」「昨日 21:05」「12/24」, and 「2025/12/24」 for another year.
 * An older day leaves out the hour, which seldom matters by then. A time ahead of [now] is written as a date.
 */
fun shortTime(
    millis: Long,
    now: Long,
    zone: TimeZone,
): String {
    val at = Instant.fromEpochMilliseconds(millis).toLocalDateTime(zone)
    val today = Instant.fromEpochMilliseconds(now).toLocalDateTime(zone).date
    val clock = "${at.hour}:${at.minute.toString().padStart(2, '0')}"
    return when (at.date) {
        today -> "今日 $clock"
        today.minus(1, DateTimeUnit.DAY) -> "昨日 $clock"
        else -> at.date.short(today)
    }
}

private fun LocalDate.short(today: LocalDate): String {
    val day = "${month.ordinal + 1}/$day"
    return if (year == today.year) day else "$year/$day"
}

/** [shortTime] for now, in the device's time zone. */
fun shortTime(millis: Long): String =
    shortTime(
        millis,
        kotlin.time.Clock.System
            .now()
            .toEpochMilliseconds(),
        TimeZone.currentSystemDefault(),
    )

/**
 * A day written `YYYY-MM-DD` (a task's 期限 or 目安), in the same short form: 「12/28」, or 「2027/1/5」 in another year
 * than [today]. Text that is not such a day is kept as it is.
 */
fun shortDate(
    iso: String,
    today: LocalDate,
): String = runCatching { LocalDate.parse(iso) }.getOrNull()?.short(today) ?: iso

/** [shortDate] against today in the device's time zone. */
fun shortDate(iso: String): String =
    shortDate(
        iso,
        kotlin.time.Clock.System
            .now()
            .toLocalDateTime(TimeZone.currentSystemDefault())
            .date,
    )
