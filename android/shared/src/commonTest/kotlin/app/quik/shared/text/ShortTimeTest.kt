package app.quik.shared.text

import kotlinx.datetime.LocalDate
import kotlinx.datetime.LocalDateTime
import kotlinx.datetime.TimeZone
import kotlinx.datetime.toInstant
import kotlin.test.Test
import kotlin.test.assertEquals

class ShortTimeTest {
    private val tokyo = TimeZone.of("Asia/Tokyo")

    private fun at(text: String) = LocalDateTime.parse(text).toInstant(tokyo).toEpochMilliseconds()

    private val now = at("2026-12-25T09:41")

    @Test
    fun todayAndYesterdayKeepTheHour() {
        assertEquals("今日 9:05", shortTime(at("2026-12-25T09:05"), now, tokyo))
        assertEquals("今日 0:00", shortTime(at("2026-12-25T00:00"), now, tokyo))
        assertEquals("昨日 23:59", shortTime(at("2026-12-24T23:59"), now, tokyo))
    }

    @Test
    fun olderDaysAreADate() {
        assertEquals("12/23", shortTime(at("2026-12-23T12:00"), now, tokyo))
        assertEquals("1/2", shortTime(at("2026-01-02T12:00"), now, tokyo))
        assertEquals("2025/12/24", shortTime(at("2025-12-24T12:00"), now, tokyo))
    }

    @Test
    fun aTaskDayIsShortToo() {
        val today = LocalDate(2026, 12, 25)
        assertEquals("12/28", shortDate("2026-12-28", today))
        assertEquals("2027/1/5", shortDate("2027-01-05", today))
        assertEquals("いつか", shortDate("いつか", today))
    }

    @Test
    fun theDayIsTheOneInTheGivenZone() {
        // 2026-12-24T16:00Z is already the 25th in Tokyo.
        val utcAfternoon = LocalDateTime.parse("2026-12-24T16:00").toInstant(TimeZone.UTC).toEpochMilliseconds()
        assertEquals("今日 1:00", shortTime(utcAfternoon, now, tokyo))
    }
}
