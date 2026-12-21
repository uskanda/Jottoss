package app.quik.shared.xpost

import app.quik.shared.delivery.SecretCipher
import app.quik.shared.sync.BlobFile
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject

/** Where posts are read (glossary: 取得の手段). */
enum class XSource {
    /** The Jottoss server the app syncs with, which reads with FxTwitter and, failing that, the reader account. */
    SERVER,

    /** The official X API v2 with the owner's Bearer Token. */
    X_API,
}

/** The X settings (app-settings spec, "Xの設定"). They stay on the device: not in the settings file, not synced. */
@Serializable
data class XSettings(
    val enabled: Boolean = false,
    val bearerToken: String = "",
    val source: XSource = XSource.SERVER,
) {
    /**
     * Posts are read only while the import is switched on and the chosen source has what it needs here: the X API a
     * token. The server also needs the sync settings, which its reader checks.
     */
    val usable: Boolean get() = enabled && (source == XSource.SERVER || bearerToken.isNotBlank())
}

/** Keeps the X settings encrypted at rest with the device key, like the LLM settings. */
class XSettingsStore(
    private val cipher: SecretCipher,
    private val file: BlobFile,
) {
    /** The stored settings; the defaults (switched off, no token) when nothing is stored or it cannot be decrypted. */
    fun load(): XSettings {
        val data = file.read() ?: return XSettings()
        return runCatching { decode(cipher.decrypt(data).decodeToString()) }.getOrNull() ?: XSettings()
    }

    fun save(settings: XSettings) {
        file.write(cipher.encrypt(json.encodeToString(XSettings.serializer(), settings).encodeToByteArray()))
    }

    fun clearToken() = save(load().copy(bearerToken = ""))

    private companion object {
        // Every field is written, so a missing "source" marks settings saved before it could be chosen.
        val json =
            Json {
                ignoreUnknownKeys = true
                encodeDefaults = true
            }

        /** Settings saved before the source could be chosen keep the X API when they have a token (app-settings spec). */
        fun decode(text: String): XSettings {
            val settings = json.decodeFromString(XSettings.serializer(), text)
            val stored = json.parseToJsonElement(text).jsonObject
            val hadToken = (stored["bearerToken"] as? JsonPrimitive)?.content?.isNotBlank() == true
            return if ("source" !in stored && hadToken) settings.copy(source = XSource.X_API) else settings
        }
    }
}
