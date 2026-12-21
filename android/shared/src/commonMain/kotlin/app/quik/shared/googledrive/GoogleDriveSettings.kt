package app.quik.shared.googledrive

/**
 * Gives the connector a Google access token for the scope that only reaches files this app created.
 * The platform implements it; tokens are never stored by the connector, written to a settings file, or sent to the sync server.
 */
interface GoogleAccessTokenProvider {
    /** A token that is valid now, or null when the user has not granted access (a consent screen would be needed). */
    suspend fun accessToken(): String?

    /** Drops a token Google rejected, so that the next [accessToken] returns a fresh one. */
    suspend fun invalidate(token: String)
}

sealed interface GoogleDriveError {
    data object BlankName : GoogleDriveError

    data object BlankFolderName : GoogleDriveError
}

/** Errors that keep a Google Drive destination from being saved (google-drive-destination spec). */
fun validateGoogleDrive(
    name: String,
    folderName: String,
): List<GoogleDriveError> =
    buildList {
        if (name.isBlank()) add(GoogleDriveError.BlankName)
        if (folderName.isBlank()) add(GoogleDriveError.BlankFolderName)
    }
