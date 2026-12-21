package app.quik.shared.todoist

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

/** The settings file and a Todoist destination (app-settings spec, add-connectors delta). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class TodoistSettingsTransferTest {
    private val config =
        DestinationConfig.Todoist(
            projectId = "6XGgm6PHrGgMpCFX",
            sectionId = "6fFPHV272WWh3gpW",
            labels = listOf("quik"),
            priority = 4,
        )
    private lateinit var db: QuikDatabase
    private lateinit var destinations: DestinationRepository
    private lateinit var transfer: SettingsTransfer

    @Before
    fun setUp() =
        runBlocking {
            db = DatabaseFactory.inMemory(ApplicationProvider.getApplicationContext(), AndroidSQLiteDriver())
            destinations = DestinationRepository(db, XorCipher)
            transfer = SettingsTransfer(db)
            destinations.save(Destination("d1", "買い物", config), Secrets(mapOf(TODOIST_API_TOKEN to "token-123")))
        }

    @After
    fun tearDown() {
        db.close()
    }

    @Test
    fun theTokenIsStoredEncryptedAndReadsBack() =
        runBlocking {
            assertEquals(config, destinations.get("d1")!!.config)
            assertEquals("token-123", destinations.secrets("d1")!!.values[TODOIST_API_TOKEN])
            val stored = db.destinationDao().get("d1")!!
            assertFalse("token-123" in stored.configJson)
            assertFalse("token-123" in stored.secretsCipher!!.decodeToString())
        }

    @Test
    fun exportCarriesTheConfigButNotTheToken() =
        runBlocking {
            val text = transfer.export()

            assertTrue("6XGgm6PHrGgMpCFX" in text)
            assertTrue("6fFPHV272WWh3gpW" in text)
            assertTrue("quik" in text)
            assertFalse("token-123" in text)
        }

    @Test
    fun anImportedTodoistDestinationAsksForItsToken() =
        runBlocking {
            val content = (SettingsFile.parse(transfer.export()) as SettingsFile.Parsed.Ok).content

            transfer.replaceWith(content)

            val imported = destinations.get("d1")!!
            assertEquals(config, imported.config)
            assertTrue(imported.needsSecretInput)
            assertEquals(Secrets(), destinations.secrets("d1"))
        }
}
