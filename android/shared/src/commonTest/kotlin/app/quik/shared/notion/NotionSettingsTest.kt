package app.quik.shared.notion

import app.quik.shared.model.ConditionCodec
import app.quik.shared.model.DestinationConfig
import app.quik.shared.model.NotionTarget
import app.quik.shared.settings.secretNames
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class NotionSettingsTest {
    private val id = "59833787-2cf9-4fdf-8782-e53db20768a5"

    @Test
    fun aCompleteInputIsValid() {
        assertEquals(emptyList(), validateNotion("日記", hasToken = true, NotionTarget.PAGE, id, titleProperty = ""))
        assertEquals(
            emptyList(),
            validateNotion("読書", hasToken = true, NotionTarget.DATA_SOURCE, "598337872cf94fdf8782e53db20768a5", titleProperty = "名前"),
        )
    }

    @Test
    fun aBlankNameAndAMissingTokenAreRejected() {
        assertEquals(
            listOf(NotionError.BlankName, NotionError.BlankToken),
            validateNotion(" ", hasToken = false, NotionTarget.PAGE, id, titleProperty = "Name"),
        )
    }

    @Test
    fun theTargetIdMustBe32HexDigits() {
        listOf("", "abc", "https://www.notion.so/My-page-598337872cf94fdf8782e53db20768a5", id + "0").forEach { bad ->
            assertEquals(
                listOf(NotionError.InvalidTargetId),
                validateNotion("日記", hasToken = true, NotionTarget.PAGE, bad, titleProperty = "Name"),
                bad,
            )
        }
    }

    @Test
    fun aDataSourceNeedsTheNameOfItsTitleProperty() {
        assertEquals(
            listOf(NotionError.BlankTitleProperty),
            validateNotion("読書", hasToken = true, NotionTarget.DATA_SOURCE, id, titleProperty = " "),
        )
    }

    @Test
    fun idsAreStoredWithoutHyphensInLowerCase() {
        assertEquals("598337872cf94fdf8782e53db20768a5", normalizeNotionId(" 59833787-2CF9-4fdf-8782-e53db20768a5 "))
    }

    @Test
    fun theConfigReadsBackFromJsonAndNamesItsSecret() {
        val config = DestinationConfig.Notion(NotionTarget.DATA_SOURCE, "598337872cf94fdf8782e53db20768a5", "名前")
        val text = ConditionCodec.json.encodeToString(DestinationConfig.serializer(), config)

        assertTrue("\"type\":\"notion\"" in text.replace(" ", ""), text)
        assertEquals(config, ConditionCodec.json.decodeFromString(DestinationConfig.serializer(), text))
        assertEquals(listOf(NOTION_TOKEN), config.secretNames())
    }
}
