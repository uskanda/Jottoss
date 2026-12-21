package app.quik.shared.llm

import app.quik.shared.delivery.SecretCipher
import app.quik.shared.sync.BlobFile
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class LlmSettingsTest {
    private object Reversing : SecretCipher {
        override fun encrypt(plain: ByteArray) = plain.reversedArray()

        override fun decrypt(data: ByteArray) = data.reversedArray()
    }

    private class MemoryFile : BlobFile {
        var data: ByteArray? = null

        override fun read() = data

        override fun write(data: ByteArray) {
            this.data = data
        }

        override fun delete() {
            data = null
        }
    }

    @Test
    fun nothingStoredMeansDisabledWithTheDefaultModel() {
        val settings = LlmSettingsStore(Reversing, MemoryFile()).load()

        assertFalse(settings.enabled)
        assertEquals("claude-haiku-5-5", settings.model)
        assertEquals("", settings.apiKey)
        assertFalse(settings.usable)
    }

    @Test
    fun settingsAreStoredEncryptedAndReadBack() {
        val file = MemoryFile()
        val store = LlmSettingsStore(Reversing, file)
        val settings = LlmSettings(enabled = true, model = "claude-sonnet-5-5", apiKey = "test-key-value")

        store.save(settings)

        assertEquals(settings, store.load())
        assertTrue(store.load().usable)
        assertFalse(file.data!!.decodeToString().contains("test-key-value"))
    }

    @Test
    fun usableNeedsBothTheSwitchAndAKey() {
        assertFalse(LlmSettings(enabled = true, apiKey = " ").usable)
        assertFalse(LlmSettings(enabled = false, apiKey = "test-key-value").usable)
    }

    @Test
    fun anUnknownStoredModelFallsBackToTheDefault() {
        val file = MemoryFile()
        val store = LlmSettingsStore(Reversing, file)
        store.save(LlmSettings(enabled = true, model = "some-retired-model", apiKey = "test-key-value"))

        assertEquals(LlmModels.DEFAULT, store.load().model)
        assertTrue(LlmModels.DEFAULT in LlmModels.ALL)
    }

    @Test
    fun unreadableDataMeansDisabled() {
        val file = MemoryFile().apply { data = "garbage".encodeToByteArray() }

        assertFalse(LlmSettingsStore(Reversing, file).load().usable)
    }

    @Test
    fun clearingTheKeyKeepsTheOtherSettings() {
        val store = LlmSettingsStore(Reversing, MemoryFile())
        store.save(LlmSettings(enabled = true, model = "claude-opus-5-5", apiKey = "test-key-value"))

        store.clearApiKey()

        assertEquals(LlmSettings(enabled = true, model = "claude-opus-5-5", apiKey = ""), store.load())
    }
}
