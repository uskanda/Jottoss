package app.quik.shared.llm

import app.quik.shared.delivery.SecretCipher
import app.quik.shared.sync.BlobFile
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/**
 * The Claude models the user can pick. Every one of them takes structured outputs and `output_config.effort`,
 * which [ClaudeRuleJudge] sends (add-llm-routing design.md, decision 4, lists the sources).
 */
object LlmModels {
    const val DEFAULT = "claude-haiku-5-5"
    val ALL = listOf(DEFAULT, "claude-sonnet-5-5", "claude-opus-5-5")
}

/** The LLM settings (app-settings spec, "LLMの設定"). They stay on the device: not in the settings file, not synced. */
@Serializable
data class LlmSettings(
    val enabled: Boolean = false,
    val model: String = LlmModels.DEFAULT,
    val apiKey: String = "",
) {
    /** The LLM is asked only while it is switched on and has a key. */
    val usable: Boolean get() = enabled && apiKey.isNotBlank()
}

/** Keeps the LLM settings encrypted at rest with the device key, like the sync settings. */
class LlmSettingsStore(
    private val cipher: SecretCipher,
    private val file: BlobFile,
) {
    /** The stored settings; the defaults (switched off, no key) when nothing is stored or it cannot be decrypted. */
    fun load(): LlmSettings {
        val data = file.read() ?: return LlmSettings()
        val stored =
            runCatching { json.decodeFromString(LlmSettings.serializer(), cipher.decrypt(data).decodeToString()) }
                .getOrNull() ?: return LlmSettings()
        return if (stored.model in LlmModels.ALL) stored else stored.copy(model = LlmModels.DEFAULT)
    }

    fun save(settings: LlmSettings) {
        file.write(cipher.encrypt(json.encodeToString(LlmSettings.serializer(), settings).encodeToByteArray()))
    }

    fun clearApiKey() = save(load().copy(apiKey = ""))

    private companion object {
        val json = Json { ignoreUnknownKeys = true }
    }
}
