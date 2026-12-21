package app.quik.shared.model

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/** The connector-specific part of a destination. Secrets are kept apart, see [Secrets]. */
@Serializable
sealed interface DestinationConfig {
    @Serializable
    @SerialName("webhook")
    data class Webhook(
        val url: String,
        /** Header names; their values are secrets. */
        val headerNames: List<String> = emptyList(),
    ) : DestinationConfig

    /** One Todoist task per memo (todoist-destination spec). The API token is a secret. */
    @Serializable
    @SerialName("todoist")
    data class Todoist(
        /** Null sends the task to the project Todoist uses by default. */
        val projectId: String? = null,
        val sectionId: String? = null,
        /** Label names. */
        val labels: List<String> = emptyList(),
        /** The API value: 1 is normal, 4 is the most urgent (shown as "優先度1" in Todoist's own apps). */
        val priority: Int = 1,
    ) : DestinationConfig

    /** A Notion page that memos are appended to, or a data source that gets one row per memo (notion-destination spec). */
    @Serializable
    @SerialName("notion")
    data class Notion(
        val target: NotionTarget,
        /** 32 hex digits, without hyphens. */
        val targetId: String,
        /** The name of the title property of the data source; unused for a page. */
        val titleProperty: String = "Name",
    ) : DestinationConfig

    /** A Google Drive folder the app creates and puts one file per memo body and attachment into (google-drive-destination spec). */
    @Serializable
    @SerialName("googleDrive")
    data class GoogleDrive(
        /** The default stays "Quik": a destination saved with it holds no folder name, so a new default would move its files. */
        val folderName: String = "Quik",
    ) : DestinationConfig

    /** The device's own photo and video storage; images and videos of a memo are saved there (local-media-destination spec). */
    @Serializable
    @SerialName("localMedia")
    data class LocalMedia(
        /** See [GoogleDrive.folderName]. */
        val folderName: String = "Quik",
    ) : DestinationConfig
}

/** Where a Notion destination writes. */
@Serializable
enum class NotionTarget {
    /** Appends blocks to the end of a page. */
    PAGE,

    /** Creates a row (a page) in a data source. */
    DATA_SOURCE,
}

data class Destination(
    val id: String,
    val name: String,
    val config: DestinationConfig,
    /** True when a secret the config needs is missing, for example after importing a settings file. */
    val needsSecretInput: Boolean = false,
)

/** Secret values of one destination, keyed by name (for a webhook, the header name). */
data class Secrets(
    val values: Map<String, String> = emptyMap(),
)
