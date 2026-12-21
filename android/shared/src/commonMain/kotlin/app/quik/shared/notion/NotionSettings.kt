package app.quik.shared.notion

import app.quik.shared.model.NotionTarget

/** The name under which a Notion destination keeps its integration token in its secrets. */
const val NOTION_TOKEN = "token"

sealed interface NotionError {
    data object BlankName : NotionError

    data object BlankToken : NotionError

    data object InvalidTargetId : NotionError

    data object BlankTitleProperty : NotionError
}

private val ID_PATTERN = Regex("[0-9a-f]{32}")

/** A Notion id as it is stored: lower case, without the hyphens Notion shows in some places. */
fun normalizeNotionId(text: String): String = text.trim().replace("-", "").lowercase()

/**
 * Errors that keep a Notion destination from being saved (notion-destination spec).
 * [hasToken] is true when a token was entered or one is already stored.
 */
fun validateNotion(
    name: String,
    hasToken: Boolean,
    target: NotionTarget,
    targetId: String,
    titleProperty: String,
): List<NotionError> =
    buildList {
        if (name.isBlank()) add(NotionError.BlankName)
        if (!hasToken) add(NotionError.BlankToken)
        if (!ID_PATTERN.matches(normalizeNotionId(targetId))) add(NotionError.InvalidTargetId)
        if (target == NotionTarget.DATA_SOURCE && titleProperty.isBlank()) add(NotionError.BlankTitleProperty)
    }
