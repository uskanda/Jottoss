package app.quik.shared.todoist

/** The name under which a Todoist destination keeps its API token in its secrets. */
const val TODOIST_API_TOKEN = "apiToken"

sealed interface TodoistError {
    data object BlankName : TodoistError

    data object BlankToken : TodoistError

    data object InvalidProjectId : TodoistError

    data object InvalidSectionId : TodoistError

    data object InvalidPriority : TodoistError
}

private val ID_PATTERN = Regex("[A-Za-z0-9]+")

/**
 * Errors that keep a Todoist destination from being saved (todoist-destination spec).
 * [hasToken] is true when a token was entered or one is already stored.
 */
fun validateTodoist(
    name: String,
    hasToken: Boolean,
    projectId: String,
    sectionId: String,
    priority: Int,
): List<TodoistError> =
    buildList {
        if (name.isBlank()) add(TodoistError.BlankName)
        if (!hasToken) add(TodoistError.BlankToken)
        if (projectId.isNotBlank() && !ID_PATTERN.matches(projectId.trim())) add(TodoistError.InvalidProjectId)
        if (sectionId.isNotBlank() && !ID_PATTERN.matches(sectionId.trim())) add(TodoistError.InvalidSectionId)
        if (priority !in 1..4) add(TodoistError.InvalidPriority)
    }

/** Label names typed as one line, separated by commas. */
fun parseLabels(text: String): List<String> = text.split(',', '、').map { it.trim() }.filter { it.isNotEmpty() }
