package app.quik.shared.inbox

import androidx.sqlite.driver.AndroidSQLiteDriver
import androidx.test.core.app.ApplicationProvider
import app.quik.shared.db.DatabaseFactory
import app.quik.shared.db.DeliveryEntity
import app.quik.shared.db.QuikDatabase
import app.quik.shared.model.EntryPoint
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class InboxActionsTest {
    private lateinit var db: QuikDatabase
    private val scheduler = RecordingScheduler()
    private val notifier = RecordingNotifier()
    private val removed = mutableListOf<String>()
    private var now = 1_000L
    private var nextId = 0
    private lateinit var service: InboxService

    @Before
    fun setUp() {
        db = DatabaseFactory.inMemory(ApplicationProvider.getApplicationContext(), AndroidSQLiteDriver())
        service =
            InboxService(
                db,
                clock = { now },
                ids = { "id${nextId++}" },
                scheduler = scheduler,
                notifier = notifier,
                files = { removed += it },
            )
    }

    @After
    fun tearDown() {
        db.close()
    }

    private suspend fun memo(body: String = "本文"): String {
        val id = service.capture(body, EntryPoint.APP, null, listOf(StoredFile("/files/a.png", "image/png", "a.png", 1)))
        service.evaluate(id)
        return id
    }

    private suspend fun delivery(
        memoId: String,
        id: String,
        status: String,
        attempts: Int = 0,
        error: String? = null,
    ) = db.deliveryDao().insert(listOf(DeliveryEntity(id, memoId, "dest", null, status, attempts, error, null)))

    private suspend fun statuses(memoId: String) = db.deliveryDao().forMemo(memoId).map { it.status }

    @Test
    fun manualRoutingMakesAPendingDelivery() =
        runBlocking {
            val m = memo()
            service.route(m, "dest")
            assertEquals(listOf("PENDING"), statuses(m))
            assertEquals(1, scheduler.scheduled.size)
        }

    @Test
    fun confirmingSendsTheAwaitingDeliveries() =
        runBlocking {
            val m = memo()
            delivery(m, "d1", "AWAITING_CONFIRMATION")
            service.confirm(m)
            assertEquals(listOf("PENDING"), statuses(m))
            assertEquals(listOf("d1"), scheduler.scheduled)
            assertEquals(listOf(m), notifier.cleared)
        }

    @Test
    fun keepingInTheInboxCancelsTheAwaitingDeliveries() =
        runBlocking {
            val m = memo()
            delivery(m, "d1", "AWAITING_CONFIRMATION")
            service.keepInInbox(m)
            assertTrue(statuses(m).isEmpty())
            assertEquals(listOf(m), notifier.cleared)
        }

    @Test
    fun changingTheDestinationReplacesTheAwaitingDelivery() =
        runBlocking {
            val m = memo()
            delivery(m, "d1", "AWAITING_CONFIRMATION")
            service.changeDestination(m, "other")
            val deliveries = db.deliveryDao().forMemo(m)
            assertEquals(listOf("other"), deliveries.map { it.destinationId })
            assertEquals(listOf("PENDING"), deliveries.map { it.status })
        }

    @Test
    fun memoCanBeEditedOnlyWithoutPendingOrSentDeliveries() =
        runBlocking {
            val awaiting = memo()
            delivery(awaiting, "d1", "AWAITING_CONFIRMATION")
            assertTrue(service.updateBody(awaiting, "直した本文"))
            assertEquals(
                "直した本文",
                db
                    .memoDao()
                    .getMemo(awaiting)!!
                    .memo.body,
            )

            val pending = memo()
            delivery(pending, "d2", "PENDING")
            assertFalse(service.updateBody(pending, "変えたい"))
            assertEquals(
                "本文",
                db
                    .memoDao()
                    .getMemo(pending)!!
                    .memo.body,
            )
            assertFalse(service.canEdit(pending))
        }

    @Test
    fun removingAnAttachmentDeletesItsFile() =
        runBlocking {
            val m = memo()
            val attachment =
                db
                    .memoDao()
                    .getMemo(m)!!
                    .attachments
                    .single()
            assertTrue(service.removeAttachment(m, attachment.id))
            assertTrue(
                db
                    .memoDao()
                    .getMemo(m)!!
                    .attachments
                    .isEmpty(),
            )
            assertEquals(listOf("/files/a.png"), removed)
        }

    @Test
    fun deletingAMemoRemovesItsFilesAndCancelsItsWork() =
        runBlocking {
            val m = memo()
            delivery(m, "d1", "PENDING")
            service.delete(m)
            assertNull(db.memoDao().getMemo(m))
            assertEquals(listOf("/files/a.png"), removed)
            assertEquals(listOf("d1"), scheduler.cancelled)
        }

    @Test
    fun retryingAFailedDeliveryStartsTheCountAgain() =
        runBlocking {
            val m = memo()
            delivery(m, "d1", "FAILED", attempts = 6, error = "HTTP 401")
            service.retry("d1")
            val d = db.deliveryDao().get("d1")!!
            assertEquals("PENDING", d.status)
            assertEquals(0, d.attempts)
            assertNull(d.lastError)
            assertEquals(listOf("d1"), scheduler.scheduled)
        }

    @Test
    fun withoutSyncArchivedMemosPastTheRetentionPeriodAreDeleted() =
        runBlocking {
            val old = memo("古い")
            val recent = memo("新しい")
            val inbox = memo("未処理")
            val day = 24L * 60 * 60 * 1000
            db.memoDao().archive(old, archivedAt = 0)
            db.memoDao().archive(recent, archivedAt = 25 * day)
            now = 31 * day

            service.releaseArchived(retentionDays = 30, syncing = false)

            assertNull(db.memoDao().getMemo(old))
            assertTrue(db.memoDao().getMemo(recent) != null)
            assertTrue(db.memoDao().getMemo(inbox) != null)
            assertEquals(1, removed.size)
        }

    @Test
    fun editsAndArchivingMoveTheChangeTime() =
        runBlocking {
            val m = memo()
            assertEquals(
                0L,
                db
                    .memoDao()
                    .getMemo(m)!!
                    .memo.updatedAt,
            )

            now = 2_000
            assertTrue(service.updateBody(m, "直した"))
            assertEquals(
                2_000L,
                db
                    .memoDao()
                    .getMemo(m)!!
                    .memo.updatedAt,
            )

            now = 3_000
            val attachment =
                db
                    .memoDao()
                    .getMemo(m)!!
                    .attachments
                    .single()
            assertTrue(service.removeAttachment(m, attachment.id))
            assertEquals(
                3_000L,
                db
                    .memoDao()
                    .getMemo(m)!!
                    .memo.updatedAt,
            )

            db.memoDao().archive(m, 4_000)
            assertEquals(
                4_000L,
                db
                    .memoDao()
                    .getMemo(m)!!
                    .memo.updatedAt,
            )
        }

    @Test
    fun deletingASyncedMemoLeavesATombstoneUnlessTheServerAskedForIt() =
        runBlocking {
            val synced = memo()
            val fromServer = memo()
            val local = memo()
            db.memoDao().setSyncedDigest(synced, "digest")
            db.memoDao().setSyncedDigest(fromServer, "digest")

            now = 5_000
            service.delete(synced)
            service.delete(fromServer, fromSync = true)
            service.delete(local)

            val tombstones = db.syncDao().tombstones()
            assertEquals(listOf(synced), tombstones.map { it.memoId })
            assertEquals(5_000L, tombstones.single().deletedAt)
        }
}
