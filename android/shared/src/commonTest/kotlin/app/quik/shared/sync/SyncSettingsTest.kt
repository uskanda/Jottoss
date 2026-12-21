package app.quik.shared.sync

import app.quik.shared.delivery.SecretCipher
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull

class SyncSettingsTest {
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
    fun onlyHttpsUrlsAreAccepted() {
        assertEquals("https://quik.example.com", SyncSettings.normalizeUrl(" https://quik.example.com/ ", allowLocalHttp = false))
        assertEquals("https://quik.example.com:8443", SyncSettings.normalizeUrl("https://quik.example.com:8443", allowLocalHttp = true))
        assertNull(SyncSettings.normalizeUrl("http://example.com", allowLocalHttp = false))
        assertNull(SyncSettings.normalizeUrl("http://example.com", allowLocalHttp = true))
        assertNull(SyncSettings.normalizeUrl("quik.example.com", allowLocalHttp = false))
        assertNull(SyncSettings.normalizeUrl("https://quik.example.com/path", allowLocalHttp = false))
        assertNull(SyncSettings.normalizeUrl("", allowLocalHttp = false))
    }

    @Test
    fun debugBuildsMayReachADevelopmentServerOverHttp() {
        assertEquals("http://10.0.2.2:8787", SyncSettings.normalizeUrl("http://10.0.2.2:8787", allowLocalHttp = true))
        assertEquals("http://localhost:8787", SyncSettings.normalizeUrl("http://localhost:8787/", allowLocalHttp = true))
        assertNull(SyncSettings.normalizeUrl("http://10.0.2.2:8787", allowLocalHttp = false))
    }

    @Test
    fun settingsAreStoredEncryptedAndReadBack() {
        val file = MemoryFile()
        val store = SyncSettingsStore(Reversing, file)
        assertNull(store.load())

        val settings = SyncSettings("https://quik.example.com", "id.access", "secret-value")
        store.save(settings)

        assertEquals(settings, store.load())
        assertFalse(file.data!!.decodeToString().contains("secret-value"))
    }

    @Test
    fun clearedOrUnreadableSettingsMeanSyncIsNotSetUp() {
        val file = MemoryFile()
        val store = SyncSettingsStore(Reversing, file)
        store.save(SyncSettings("https://quik.example.com", "id", "secret"))

        file.data = "not what was stored".encodeToByteArray()
        assertNull(store.load())

        store.save(SyncSettings("https://quik.example.com", "id", "secret"))
        store.clear()
        assertNull(store.load())
    }
}
