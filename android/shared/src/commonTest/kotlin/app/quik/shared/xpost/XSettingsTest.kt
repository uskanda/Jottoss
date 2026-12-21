package app.quik.shared.xpost

import app.quik.shared.delivery.SecretCipher
import app.quik.shared.sync.BlobFile
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class XSettingsTest {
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
    fun nothingStoredMeansDisabled() {
        val settings = XSettingsStore(Reversing, MemoryFile()).load()

        assertFalse(settings.enabled)
        assertEquals("", settings.bearerToken)
        assertEquals(XSource.SERVER, settings.source)
        assertFalse(settings.usable)
    }

    @Test
    fun savedSettingsReadBackAndAreNotStoredInTheClear() {
        val file = MemoryFile()
        val store = XSettingsStore(Reversing, file)

        store.save(XSettings(enabled = true, bearerToken = "secret-token"))

        assertEquals(XSettings(true, "secret-token"), XSettingsStore(Reversing, file).load())
        assertTrue(store.load().usable)
        assertFalse("secret-token" in file.data!!.decodeToString())
    }

    @Test
    fun theXApiWithoutATokenIsNotUsable() {
        assertFalse(XSettings(enabled = true, bearerToken = " ", source = XSource.X_API).usable)
        assertFalse(XSettings(enabled = false, bearerToken = "t", source = XSource.X_API).usable)
    }

    @Test
    fun theServerNeedsNoToken() {
        assertTrue(XSettings(enabled = true, source = XSource.SERVER).usable)
        assertFalse(XSettings(enabled = false, source = XSource.SERVER).usable)
    }

    @Test
    fun theChosenSourceReadsBack() {
        val file = MemoryFile()
        XSettingsStore(Reversing, file).save(XSettings(enabled = true, bearerToken = "t", source = XSource.X_API))

        assertEquals(XSource.X_API, XSettingsStore(Reversing, file).load().source)
    }

    @Test
    fun settingsSavedBeforeTheSourceCouldBeChosenKeepUsingTheXApiWhenTheyHaveAToken() {
        fun stored(json: String) = MemoryFile().apply { data = json.encodeToByteArray().reversedArray() }

        assertEquals(
            XSettings(enabled = true, bearerToken = "t", source = XSource.X_API),
            XSettingsStore(Reversing, stored("""{"enabled":true,"bearerToken":"t"}""")).load(),
        )
        assertEquals(XSource.SERVER, XSettingsStore(Reversing, stored("""{"enabled":true,"bearerToken":""}""")).load().source)
        assertEquals(XSource.SERVER, XSettingsStore(Reversing, stored("""{"enabled":false}""")).load().source)
    }

    @Test
    fun clearingTheTokenKeepsTheSwitch() {
        val store = XSettingsStore(Reversing, MemoryFile())
        store.save(XSettings(true, "t"))

        store.clearToken()

        assertEquals(XSettings(true, ""), store.load())
    }

    @Test
    fun unreadableDataMeansDisabled() {
        val file = MemoryFile().apply { data = "garbage".encodeToByteArray() }

        assertEquals(XSettings(), XSettingsStore(Reversing, file).load())
    }
}
