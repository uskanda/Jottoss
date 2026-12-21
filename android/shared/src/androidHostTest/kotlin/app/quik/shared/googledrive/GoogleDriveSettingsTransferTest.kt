package app.quik.shared.googledrive

import androidx.sqlite.driver.AndroidSQLiteDriver
import androidx.test.core.app.ApplicationProvider
import app.quik.shared.db.DatabaseFactory
import app.quik.shared.db.QuikDatabase
import app.quik.shared.delivery.DestinationRepository
import app.quik.shared.delivery.XorCipher
import app.quik.shared.model.Destination
import app.quik.shared.model.DestinationConfig
import app.quik.shared.model.Secrets
import app.quik.shared.settings.SettingsFile
import app.quik.shared.settings.SettingsTransfer
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The settings file and a Google Drive destination (app-settings spec, add-connectors delta). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class GoogleDriveSettingsTransferTest {
    private val config = DestinationConfig.GoogleDrive("Quikの画像")
    private lateinit var db: QuikDatabase
    private lateinit var destinations: DestinationRepository
    private lateinit var transfer: SettingsTransfer

    @Before
    fun setUp() =
        runBlocking {
            db = DatabaseFactory.inMemory(ApplicationProvider.getApplicationContext(), AndroidSQLiteDriver())
            destinations = DestinationRepository(db, XorCipher)
            transfer = SettingsTransfer(db)
            destinations.save(Destination("d1", "画像", config), Secrets())
        }

    @After
    fun tearDown() {
        db.close()
    }

    @Test
    fun exportCarriesTheFolderName() =
        runBlocking {
            assertTrue("Quikの画像" in transfer.export())
        }

    @Test
    fun anImportedGoogleDriveDestinationNeedsNoInput() =
        runBlocking {
            val content = (SettingsFile.parse(transfer.export()) as SettingsFile.Parsed.Ok).content

            transfer.replaceWith(content)

            val imported = destinations.get("d1")!!
            assertEquals(config, imported.config)
            assertFalse(imported.needsSecretInput)
        }
}
