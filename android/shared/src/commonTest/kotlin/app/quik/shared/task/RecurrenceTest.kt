package app.quik.shared.task

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull

class RecurrenceTest {
    private fun task(
        rule: String?,
        dates: String = "\"soft_target\":\"2026-12-29\"",
    ) = TaskJson.decodeFromString(
        Task.serializer(),
        """{"id":"t","title":"x","status":"active","created_at":"","recurrence":$rule,$dates}""",
    )

    /** Rules as the server answers them, the kind the form shows, and the words the server uses for them. */
    private val rules =
        listOf(
            Triple("""{"unit":"day","anchor":"2026-12-29"}""", RepeatKind.DAILY, "毎日"),
            Triple("""{"unit":"week","weekdays":[1,2,3,4,5],"anchor":"2026-12-29"}""", RepeatKind.WORKDAYS, "平日毎日"),
            Triple("""{"unit":"week","weekdays":[1,3],"anchor":"2026-12-29"}""", RepeatKind.WEEKLY, "毎週 月・水曜"),
            Triple(
                """{"unit":"month","day":31,"anchor":"2026-12-31","until":"2027-03-31"}""",
                RepeatKind.MONTHLY,
                "毎月末日（2027-03-31まで）",
            ),
            Triple("""{"unit":"year","month":10,"day":31,"anchor":"2027-10-31"}""", RepeatKind.YEARLY, "毎年10月31日"),
            Triple("""{"unit":"week","interval":2,"weekdays":[6],"anchor":"2026-12-26"}""", RepeatKind.INTERVAL, "2週間ごとの土曜"),
            Triple("""{"unit":"month","interval":3,"day":31,"anchor":"2026-11-30"}""", RepeatKind.INTERVAL, "3か月ごとの末日"),
            Triple("""{"unit":"month","interval":6,"basis":"completion","anchor":"2026-12-29"}""", RepeatKind.COMPLETION, "完了の6か月後"),
        )

    @Test
    fun aRuleComesBackFromTheFormUnchanged() =
        rules.forEach { (json, kind, words) ->
            val rule = assertNotNull(task(json).recurrence)
            val form = task(json).repeatForm("2026-12-29")
            assertEquals(kind, form.kind, json)
            assertNull(form.problem("2026-12-29"), json)
            val sent = assertNotNull(form.rule())
            // The server keeps the anchor of an unchanged rule, so only a rule that counts an interval sends it.
            assertEquals(rule.copy(anchor = null, dateField = TaskDateField.SOFT_TARGET), sent.copy(anchor = null), json)
            if (kind == RepeatKind.INTERVAL) assertEquals(rule.anchor, sent.anchor, json)
            assertEquals(words, rule.label())
        }

    @Test
    fun aNewRuleStartsFromTheDateOfTheTask() {
        val form = task("null", "\"hard_due\":\"2027-01-19\"").repeatForm("2026-12-29")
        assertEquals(RepeatKind.NONE, form.kind)
        assertNull(form.rule())
        assertEquals(setOf(2), form.weekdays)
        assertEquals(TaskDateField.HARD_DUE, form.field)
        assertEquals("毎月19日", form.copy(kind = RepeatKind.MONTHLY).rule()?.label())
    }

    @Test
    fun aFormThatCannotBeSavedSaysWhy() {
        val form = task("null").repeatForm("2026-12-29")
        assertEquals("繰り返す曜日を選んでください。", form.copy(kind = RepeatKind.WEEKLY, weekdays = emptySet()).problem("2026-12-29"))
        listOf("", "0", "1000").forEach {
            assertEquals("間隔は1から999の数で入れてください。", form.copy(kind = RepeatKind.COMPLETION, interval = it).problem("2026-12-29"))
        }
    }

    @Test
    fun aRuleTheServerRefusesIsStoppedHere() {
        val form = task("null").repeatForm("2026-12-29")
        val february = form.copy(kind = RepeatKind.YEARLY, month = 2)
        assertEquals("2月31日という日はありません。", february.copy(day = 31).problem("2026-12-29"))
        assertNull(february.copy(day = 29).problem("2026-12-29"))
        val ending = form.copy(kind = RepeatKind.DAILY, until = "2026-12-29")
        assertNull(ending.problem("2026-12-29"))
        assertEquals("終了日は、最初の回の日付（2026-12-30）以降にしてください。", ending.problem("2026-12-30"))
    }

    @Test
    fun daysAreCountedInJapan() {
        assertEquals("1970-01-01", tokyoDate(0))
        assertEquals("1970-01-02", tokyoDate(15 * 3_600_000L))
    }
}
