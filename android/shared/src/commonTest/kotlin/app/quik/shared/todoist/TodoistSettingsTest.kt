package app.quik.shared.todoist

import app.quik.shared.model.ConditionCodec
import app.quik.shared.model.DestinationConfig
import app.quik.shared.settings.SettingsFile
import app.quik.shared.settings.secretNames
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertTrue

class TodoistSettingsTest {
    private val config = DestinationConfig.Todoist(projectId = "6XGgm6PHrGgMpCFX", labels = listOf("quik"), priority = 3)

    @Test
    fun aCompleteInputIsValid() {
        assertEquals(emptyList(), validateTodoist("買い物", hasToken = true, projectId = "6XGgm6PHrGgMpCFX", sectionId = "", priority = 1))
        assertEquals(emptyList(), validateTodoist("買い物", hasToken = true, projectId = " ", sectionId = "2203306141", priority = 4))
    }

    @Test
    fun aBlankNameAndAMissingTokenAreRejected() {
        assertEquals(
            listOf(TodoistError.BlankName, TodoistError.BlankToken),
            validateTodoist(" ", hasToken = false, projectId = "", sectionId = "", priority = 1),
        )
    }

    @Test
    fun idsMustBeLettersAndDigits() {
        assertEquals(
            listOf(TodoistError.InvalidProjectId, TodoistError.InvalidSectionId),
            validateTodoist(
                "買い物",
                hasToken = true,
                projectId = "https://app.todoist.com/app/project/x-6XGgm",
                sectionId = "a b",
                priority = 1,
            ),
        )
    }

    @Test
    fun priorityMustBeOneToFour() {
        assertEquals(
            listOf(TodoistError.InvalidPriority),
            validateTodoist("買い物", hasToken = true, projectId = "", sectionId = "", priority = 5),
        )
        assertEquals(
            listOf(TodoistError.InvalidPriority),
            validateTodoist("買い物", hasToken = true, projectId = "", sectionId = "", priority = 0),
        )
    }

    @Test
    fun labelsAreSplitAtCommas() {
        assertEquals(listOf("quik", "買い物", "後で"), parseLabels(" quik, 買い物、後で ,, "))
        assertEquals(emptyList(), parseLabels("  "))
    }

    @Test
    fun theConfigIsStoredWithItsKindAndReadsBack() {
        val text = ConditionCodec.json.encodeToString(DestinationConfig.serializer(), config)

        assertTrue("\"type\":\"todoist\"" in text, text)
        assertEquals(config, ConditionCodec.json.decodeFromString(DestinationConfig.serializer(), text))
    }

    @Test
    fun theOnlySecretIsTheApiToken() {
        assertEquals(listOf(TODOIST_API_TOKEN), config.secretNames())
    }

    @Test
    fun theSettingsFileCarriesTheConfigAndReadsBack() {
        val content = SettingsFile.Content(listOf(SettingsFile.DestinationEntry("d1", "買い物", config)), emptyList())

        val text = SettingsFile.encode(content)

        assertTrue("6XGgm6PHrGgMpCFX" in text, text)
        assertFalse(TODOIST_API_TOKEN in text, text)
        assertEquals(content, assertIs<SettingsFile.Parsed.Ok>(SettingsFile.parse(text)).content)
    }
}
