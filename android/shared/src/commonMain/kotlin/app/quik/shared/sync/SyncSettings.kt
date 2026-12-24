package app.quik.shared.sync

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** Where to sync and the Cloudflare Access service token that lets the device in (app-settings spec, "同期の設定"). */
@Serializable
data class SyncSettings(
    val serverUrl: String,
    val clientId: String,
    val clientSecret: String,
) {
    companion object {
        private val LOCAL_HOSTS = setOf("localhost", "127.0.0.1", "10.0.2.2")
        private val URL = Regex("""^(https?)://([A-Za-z0-9.-]+)(:\d{1,5})?/?$""")

        /**
         * The server URL without a trailing slash, or null when it is not acceptable. Only https is accepted;
         * [allowLocalHttp] (debug builds) also lets http reach a development server on this machine.
         */
        fun normalizeUrl(
            input: String,
            allowLocalHttp: Boolean,
        ): String? {
            val match = URL.matchEntire(input.trim()) ?: return null
            val (scheme, host) = match.destructured
            if (scheme == "http" && !(allowLocalHttp && host in LOCAL_HOSTS)) return null
            return input.trim().trimEnd('/')
        }
    }
}

/** Encrypts small secrets with a key that never leaves the device (Android Keystore on Android). */
interface SecretCipher {
    fun encrypt(plain: ByteArray): ByteArray

    fun decrypt(data: ByteArray): ByteArray
}

/** A single small file in the app's own storage. */
interface BlobFile {
    fun read(): ByteArray?

    fun write(data: ByteArray)

    fun delete()
}

/** Keeps the sync settings encrypted at rest with the device key (Android Keystore on Android). */
class SyncSettingsStore(
    private val cipher: SecretCipher,
    private val file: BlobFile,
) {
    /** Null when sync is not set up, or when the stored settings can no longer be decrypted. */
    fun load(): SyncSettings? {
        val data = file.read() ?: return null
        return runCatching { Json.decodeFromString(SyncSettings.serializer(), cipher.decrypt(data).decodeToString()) }.getOrNull()
    }

    fun save(settings: SyncSettings) {
        file.write(cipher.encrypt(Json.encodeToString(SyncSettings.serializer(), settings).encodeToByteArray()))
    }

    fun clear() = file.delete()
}
