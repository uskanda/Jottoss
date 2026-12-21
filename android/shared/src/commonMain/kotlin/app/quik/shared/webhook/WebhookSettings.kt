package app.quik.shared.webhook

sealed interface WebhookError {
    data object BlankName : WebhookError

    data object NotHttps : WebhookError

    data object InvalidUrl : WebhookError

    data object BlankHeaderName : WebhookError
}

/** Errors that keep a webhook destination from being saved (webhook-destination spec). */
fun validateWebhook(
    name: String,
    url: String,
    headerNames: List<String>,
): List<WebhookError> =
    buildList {
        if (name.isBlank()) add(WebhookError.BlankName)
        val trimmed = url.trim()
        when {
            !trimmed.startsWith("https://", ignoreCase = true) -> add(WebhookError.NotHttps)
            !Regex("""^https://[^\s/:?#@]+(\.[^\s/:?#@]+)*(:\d+)?([/?#]\S*)?$""", RegexOption.IGNORE_CASE).matches(trimmed) ->
                add(WebhookError.InvalidUrl)
        }
        if (headerNames.any { it.isBlank() }) add(WebhookError.BlankHeaderName)
    }

/** What the settings screen shows after a test send. */
data class TestSendResult(
    val statusCode: Int?,
    val success: Boolean,
    val error: String?,
)
