package app.quik.shared.delivery

import androidx.sqlite.driver.AndroidSQLiteDriver
import androidx.test.core.app.ApplicationProvider
import app.quik.shared.db.AttachmentEntity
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
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** delivery spec, "受け付けない添付": the runner asks the connector before it sends. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class AttachmentSupportTest {
    private class PickyConnector(
        override val attachmentSupport: AttachmentSupport,
    ) : Connector {
        var calls = 0

        override suspend fun send(
            delivery: Delivery,
            memo: Memo,
            attachments: List<Attachment>,
            config: DestinationConfig,
            secrets: Secrets,
        ): SendResult {
            calls++
            return SendResult.Success
        }
    }

    private lateinit var db: QuikDatabase
    private lateinit var destinations: DestinationRepository
    private val notifier = RecordingNotifier()

    @Before
    fun setUp() =
        runBlocking {
            db = DatabaseFactory.inMemory(ApplicationProvider.getApplicationContext(), AndroidSQLiteDriver())
            destinations = DestinationRepository(db, XorCipher)
            destinations.save(Destination("dest", "保存先", DestinationConfig.Webhook("https://example.com/hook")), Secrets())
            db.memoDao().insertMemo(MemoEntity("m", "本文", 1, "APP", null, true, null))
            db.deliveryDao().insert(listOf(DeliveryEntity("d1", "m", "dest", null, "PENDING", 0, null, null)))
        }

    @After
    fun tearDown() {
        db.close()
    }

    private suspend fun attach(
        mimeType: String,
        fileName: String,
        size: Long,
    ) = db.memoDao().insertAttachments(listOf(AttachmentEntity(fileName, "m", "/files/$fileName", mimeType, fileName, size)))

    private suspend fun run(connector: Connector) = DeliveryRunner(db, destinations, { connector }, { 99L }, notifier).run("d1")

    @Test
    fun aFileOverTheConnectorsLimitFailsWithoutCallingIt() =
        runBlocking {
            attach("video/mp4", "clip.mp4", 30L * 1024 * 1024)
            val connector = PickyConnector(AttachmentSupport(maxBytes = 25L * 1024 * 1024))

            assertEquals(Outcome.Failed, run(connector))

            assertEquals(0, connector.calls)
            val delivery = db.deliveryDao().get("d1")!!
            assertEquals("FAILED", delivery.status)
            assertTrue(delivery.lastError, "clip.mp4" in delivery.lastError!! && "25MB" in delivery.lastError!!)
            assertEquals(listOf("d1"), notifier.failed)
        }

    @Test
    fun aKindTheConnectorDoesNotTakeFailsWithoutCallingIt() =
        runBlocking {
            attach("video/mp4", "clip.mp4", 3)
            val connector = PickyConnector(AttachmentSupport(accepts = { it.startsWith("image/") }))

            assertEquals(Outcome.Failed, run(connector))

            assertEquals(0, connector.calls)
            assertTrue("clip.mp4" in db.deliveryDao().get("d1")!!.lastError!!)
        }

    @Test
    fun attachmentsWithinTheLimitsAreSent() =
        runBlocking {
            attach("image/png", "a.png", 3)
            val connector = PickyConnector(AttachmentSupport(maxBytes = 25L * 1024 * 1024))

            assertEquals(Outcome.Sent, run(connector))
            assertEquals(1, connector.calls)
        }

    @Test
    fun aConnectorThatSaysNothingTakesEverything() =
        runBlocking {
            attach("video/mp4", "clip.mp4", 300L * 1024 * 1024)
            val connector = ScriptedConnector(SendResult.Success)

            assertEquals(Outcome.Sent, run(connector))
            assertEquals(1, connector.calls)
        }
}
