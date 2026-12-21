package app.quik.shared.delivery

import androidx.sqlite.driver.AndroidSQLiteDriver
import androidx.test.core.app.ApplicationProvider
import app.quik.shared.db.DatabaseFactory
import app.quik.shared.db.DeliveryEntity
import app.quik.shared.db.MemoEntity
import app.quik.shared.db.QuikDatabase
import app.quik.shared.inbox.RecordingNotifier
import app.quik.shared.model.Attachment
import app.quik.shared.model.Delivery
import app.quik.shared.model.Destination
import app.quik.shared.model.DestinationConfig
import app.quik.shared.model.Memo
import app.quik.shared.model.Secrets
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Reversible stand-in for the Keystore cipher. */
object XorCipher : SecretCipher {
    override fun encrypt(plain: ByteArray) = plain.map { (it.toInt() xor 0x5A).toByte() }.toByteArray()

    override fun decrypt(data: ByteArray) = encrypt(data)
}

class ScriptedConnector(
    vararg results: SendResult,
) : Connector {
    private val queue = ArrayDeque(results.toList())
    var calls = 0
    var lastSecrets: Secrets? = null

    override suspend fun send(
        delivery: Delivery,
        memo: Memo,
        attachments: List<Attachment>,
        config: DestinationConfig,
        secrets: Secrets,
    ): SendResult {
        calls++
        lastSecrets = secrets
        return queue.removeFirst()
    }
}

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class DeliveryRunnerTest {
    private lateinit var db: QuikDatabase
    private lateinit var destinations: DestinationRepository
    private val notifier = RecordingNotifier()

    @Before
    fun setUp() =
        runBlocking {
            db = DatabaseFactory.inMemory(ApplicationProvider.getApplicationContext(), AndroidSQLiteDriver())
            destinations = DestinationRepository(db, XorCipher)
            destinations.save(
                Destination("dest", "画像の保存", DestinationConfig.Webhook("https://example.com/hook", listOf("Authorization"))),
                Secrets(mapOf("Authorization" to "Bearer t")),
            )
            db.memoDao().insertMemo(MemoEntity("m", "本文", 1, "APP", null, true, null))
        }

    @After
    fun tearDown() {
        db.close()
    }

    private suspend fun addDelivery(
        id: String,
        status: String = "PENDING",
        destinationId: String = "dest",
    ) = db.deliveryDao().insert(listOf(DeliveryEntity(id, "m", destinationId, null, status, 0, null, null)))

    private fun runner(connector: Connector) = DeliveryRunner(db, destinations, { connector }, { 99L }, notifier)

    @Test
    fun successSendsWithDecryptedSecretsAndArchivesTheMemo() =
        runBlocking {
            addDelivery("d1")
            val connector = ScriptedConnector(SendResult.Success)

            assertEquals(Outcome.Sent, runner(connector).run("d1"))

            assertEquals("SENT", db.deliveryDao().get("d1")!!.status)
            assertEquals(mapOf("Authorization" to "Bearer t"), connector.lastSecrets!!.values)
            assertEquals(
                99L,
                db
                    .memoDao()
                    .getMemo("m")!!
                    .memo.archivedAt,
            )
        }

    @Test
    fun memoStaysInTheInboxWhileAnotherDeliveryIsOpen() =
        runBlocking {
            addDelivery("d1")
            addDelivery("d2")

            runner(ScriptedConnector(SendResult.Success)).run("d1")

            assertNull(
                db
                    .memoDao()
                    .getMemo("m")!!
                    .memo.archivedAt,
            )
        }

    @Test
    fun sentDeliveryIsNeverSentAgain() =
        runBlocking {
            addDelivery("d1", status = "SENT")
            val connector = ScriptedConnector()

            assertNull(runner(connector).run("d1"))
            assertEquals(0, connector.calls)
        }

    @Test
    fun awaitingConfirmationIsNotSent() =
        runBlocking {
            addDelivery("d1", status = "AWAITING_CONFIRMATION")
            val connector = ScriptedConnector()

            assertNull(runner(connector).run("d1"))
            assertEquals(0, connector.calls)
        }

    @Test
    fun temporaryFailureAsksForARetry() =
        runBlocking {
            addDelivery("d1")

            assertEquals(Outcome.Retry, runner(ScriptedConnector(SendResult.Retryable("HTTP 503"))).run("d1"))

            val d = db.deliveryDao().get("d1")!!
            assertEquals("PENDING", d.status)
            assertEquals(1, d.attempts)
            assertTrue(notifier.failed.isEmpty())
        }

    @Test
    fun permanentFailureIsRecordedAndNotified() =
        runBlocking {
            addDelivery("d1")

            assertEquals(Outcome.Failed, runner(ScriptedConnector(SendResult.Permanent("HTTP 401"))).run("d1"))

            assertEquals("HTTP 401", db.deliveryDao().get("d1")!!.lastError)
            assertEquals(listOf("d1"), notifier.failed)
        }

    @Test
    fun missingDestinationFails() =
        runBlocking {
            addDelivery("d1", destinationId = "gone")
            val connector = ScriptedConnector()

            assertEquals(Outcome.Failed, runner(connector).run("d1"))
            assertEquals(0, connector.calls)
            assertNotNull(db.deliveryDao().get("d1")!!.lastError)
        }

    @Test
    fun destinationThatNeedsSecretsFailsWithoutSending() =
        runBlocking {
            destinations.save(
                Destination("dest", "画像の保存", DestinationConfig.Webhook("https://example.com/hook", listOf("Authorization")), true),
                Secrets(),
            )
            addDelivery("d1")
            val connector = ScriptedConnector()

            assertEquals(Outcome.Failed, runner(connector).run("d1"))
            assertEquals(0, connector.calls)
        }
}
