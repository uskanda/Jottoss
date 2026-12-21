package app.quik.shared.settings

import androidx.sqlite.driver.AndroidSQLiteDriver
import androidx.test.core.app.ApplicationProvider
import app.quik.shared.db.DatabaseFactory
import app.quik.shared.db.QuikDatabase
import app.quik.shared.db.toEntity
import app.quik.shared.db.toModel
import app.quik.shared.delivery.DestinationRepository
import app.quik.shared.delivery.XorCipher
import app.quik.shared.model.Condition
import app.quik.shared.model.ContentKind
import app.quik.shared.model.Destination
import app.quik.shared.model.DestinationConfig
import app.quik.shared.model.Rule
import app.quik.shared.model.Secrets
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class SettingsTransferTest {
    private lateinit var db: QuikDatabase
    private lateinit var destinations: DestinationRepository
    private lateinit var transfer: SettingsTransfer

    @Before
    fun setUp() =
        runBlocking {
            db = DatabaseFactory.inMemory(ApplicationProvider.getApplicationContext(), AndroidSQLiteDriver())
            destinations = DestinationRepository(db, XorCipher)
            transfer = SettingsTransfer(db)
            destinations.save(
                Destination("d1", "画像の保存", DestinationConfig.Webhook("https://hooks.example.com/in", listOf("Authorization"))),
                Secrets(mapOf("Authorization" to "Bearer secret")),
            )
            db.ruleDao().upsert(Rule("r1", "画像", true, 1, listOf(Condition.KindIs(ContentKind.IMAGE)), "d1").toEntity())
        }

    @After
    fun tearDown() {
        db.close()
    }

    @Test
    fun exportLeavesSecretValuesOut() =
        runBlocking {
            val text = transfer.export()
            assertTrue("Authorization" in text)
            assertFalse("Bearer secret" in text)
        }

    @Test
    fun importReplacesRulesAndDestinationsAndAsksForSecrets() =
        runBlocking {
            val other =
                SettingsFile.encode(
                    SettingsFile.Content(
                        listOf(
                            SettingsFile.DestinationEntry(
                                "d2",
                                "別の端末の転送先",
                                DestinationConfig.Webhook("https://other.example.com", listOf("X-Token")),
                            ),
                            SettingsFile.DestinationEntry("d3", "ヘッダーなし", DestinationConfig.Webhook("https://open.example.com")),
                        ),
                        listOf(
                            SettingsFile.RuleEntry(
                                "r2",
                                "未来の条件",
                                true,
                                1,
                                """[{"type":"naturalLanguage","text":"食べ物"}]""",
                                "d2",
                                app.quik.shared.model.SendMode.AUTO,
                                false,
                            ),
                        ),
                    ),
                )
            val content = (SettingsFile.parse(other) as SettingsFile.Parsed.Ok).content

            transfer.replaceWith(content)

            assertEquals(
                listOf("d2", "d3"),
                db
                    .destinationDao()
                    .all()
                    .map { it.id }
                    .sorted(),
            )
            val imported = destinations.get("d2")!!
            assertTrue(imported.needsSecretInput)
            assertFalse(destinations.get("d3")!!.needsSecretInput)
            val rule =
                db
                    .ruleDao()
                    .all()
                    .single()
                    .toModel()
            assertEquals("r2", rule.id)
            assertNotNull(rule.invalidReason)
        }
}
