package app.quik.shared.settings

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class RetentionDaysTest {
    @Test
    fun defaultIsThirtyDays() = assertEquals(30, RetentionDays.DEFAULT)

    @Test
    fun oneToThreeHundredSixtyFiveDaysAreAccepted() {
        assertTrue(RetentionDays.isValid(1))
        assertTrue(RetentionDays.isValid(7))
        assertTrue(RetentionDays.isValid(365))
        assertFalse(RetentionDays.isValid(0))
        assertFalse(RetentionDays.isValid(366))
        assertFalse(RetentionDays.isValid(-1))
    }

    @Test
    fun parsingRejectsTextAndOutOfRangeValues() {
        assertEquals(7, RetentionDays.parse("7"))
        assertNull(RetentionDays.parse("abc"))
        assertNull(RetentionDays.parse(""))
        assertNull(RetentionDays.parse("400"))
    }
}
