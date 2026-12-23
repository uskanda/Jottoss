package app.quik.shared.sync

import androidx.sqlite.driver.AndroidSQLiteDriver
import androidx.test.core.app.ApplicationProvider
import app.quik.shared.db.DatabaseFactory
import app.quik.shared.db.DestinationEntity
import app.quik.shared.db.QuikDatabase
import app.quik.shared.db.RuleEntity
import app.quik.shared.inbox.InboxService
import app.quik.shared.inbox.RecordingNotifier
import app.quik.shared.inbox.RecordingScheduler
import app.quik.shared.inbox.StoredFile
import app.quik.shared.model.Condition
import app.quik.shared.model.ConditionCodec
import app.quik.shared.model.DestinationConfig
import app.quik.shared.model.EntryPoint
import app.quik.shared.model.SendMode
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The scenarios of the sync spec, with the device's real database and a server that follows the server's rules. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class SyncEngineTest {
    private lateinit var db: QuikDatabase
    private lateinit var inbox: InboxService
    private lateinit var engine: SyncEngine
    private val server = FakeSyncServer()
    private val scheduler = RecordingScheduler()
    private val disk = mutableMapOf<String, ByteArray>()
    private var configured = true
    private var now = 1_000L
    private var nextId = 0

    private val files =
        object : AttachmentFiles {
            override fun read(path: String) = disk[path]

            override fun write(
                fileName: String,
                data: ByteArray,
            ): String = "/synced/${nextId++}-$fileName".also { disk[it] = data }

            override fun remove(path: String) {
                disk.remove(path)
            }
        }

    @Before
    fun setUp() {
        db = DatabaseFactory.inMemory(ApplicationProvider.getApplicationContext(), AndroidSQLiteDriver())
        inbox = InboxService(db, { now }, { "id${nextId++}" }, scheduler, RecordingNotifier(), { disk.remove(it) })
        engine = SyncEngine(db, inbox, files, { now }, api = { server.takeIf { configured } })
    }

    @After
    fun tearDown() {
        db.close()
    }

    private suspend fun capture(
        body: String,
        vararg attachments: StoredFile,
    ): String {
        now += 10
        val id = inbox.capture(body, EntryPoint.APP, null, attachments.toList())
        inbox.evaluate(id)
        return id
    }

    private fun file(
        path: String,
        size: Int = 3,
        declaredSize: Long = size.toLong(),
    ): StoredFile {
        disk[path] = ByteArray(size) { 7 }
        return StoredFile(path, "image/png", path.substringAfterLast('/'), declaredSize)
    }

    private suspend fun addDestination() {
        val config =
            ConditionCodec.json.encodeToString(
                DestinationConfig.serializer(),
                DestinationConfig.Webhook("https://example.com/hook"),
            )
        db.destinationDao().upsert(DestinationEntity("dest", "ノート", config, null, false))
    }

    /** A rule that sends every memo recorded on the web to one destination without asking. */
    private suspend fun autoRuleForWeb() {
        addDestination()
        val conditions = ConditionCodec.encode(listOf(Condition.EntryPointIs(EntryPoint.WEB)))
        db.ruleDao().upsert(RuleEntity("rule", "Webのメモ", true, 0, conditions, "dest", SendMode.AUTO.name, false))
    }

    private suspend fun sync() = assertEquals(SyncOutcome.Success, engine.run())

    private suspend fun body(id: String) =
        db
            .memoDao()
            .getMemo(id)
            ?.memo
            ?.body

    @Test
    fun withoutSettingsNothingIsSent() =
        runBlocking {
            configured = false
            capture("端末だけのメモ")

            assertEquals(SyncOutcome.NotConfigured, engine.run())
            assertTrue(server.requests.isEmpty())
        }

    @Test
    fun theFirstSyncSendsEveryMemoWithItsFiles() =
        runBlocking {
            val a = capture("一つ目", file("/files/a.png"))
            val b = capture("二つ目")
            val archived = capture("送り終えた")
            db.memoDao().archive(archived, 500)

            sync()

            assertEquals(setOf(a, b, archived), server.visible().map { it.id }.toSet())
            val sent = server.memos.getValue(a)
            assertEquals("一つ目", sent.body)
            assertTrue(sent.attachments.single().stored)
            assertEquals(3, server.files.getValue(sent.attachments.single().id).size)
            assertEquals(500L, server.memos.getValue(archived).archivedAt)
        }

    @Test
    fun manyMemosGoOutInSeveralSmallRequests() =
        runBlocking {
            val ids = (1..45).map { capture("メモ$it") }

            sync()

            assertEquals(ids.toSet(), server.visible().map { it.id }.toSet())
            val sizes = server.requests.map { it.changes.size }
            assertTrue("requests: $sizes", sizes.all { it <= 20 })
            assertEquals(45, sizes.sum())
        }

    @Test
    fun aVideoAttachmentIsSentWithItsType() =
        runBlocking {
            disk["/files/clip.mp4"] = ByteArray(9) { 7 }
            val id = capture("動画つき", StoredFile("/files/clip.mp4", "video/mp4", "clip.mp4", 9))

            sync()

            val sent =
                server.memos
                    .getValue(id)
                    .attachments
                    .single()
            assertEquals("video/mp4", sent.mimeType)
            assertTrue(sent.stored)
            assertEquals(9, server.files.getValue(sent.id).size)
        }

    @Test
    fun anUnchangedMemoIsNotSentAgainButAChangedOneIs() =
        runBlocking {
            val id = capture("本文")
            sync()
            sync()
            assertTrue(
                server.requests
                    .last()
                    .changes
                    .isEmpty(),
            )

            now += 10
            inbox.updateBody(id, "直した本文")
            sync()
            assertEquals(
                listOf(id),
                server.requests
                    .last()
                    .changes
                    .map { it.id },
            )
            assertEquals("直した本文", server.memos.getValue(id).body)
        }

    @Test
    fun deliveryStatesReachTheServerWithTheDestinationName() =
        runBlocking {
            addDestination()
            val id = capture("送るメモ")
            sync()

            inbox.route(id, "dest")
            sync()

            val delivery =
                server.memos
                    .getValue(id)
                    .deliveries
                    .single()
            assertEquals("ノート", delivery.destinationName)
            assertEquals("PENDING", delivery.status)
        }

    @Test
    fun aMemoRecordedOnTheWebArrivesWithItsFileAndIsEvaluatedOnce() =
        runBlocking {
            autoRuleForWeb()
            server.webRecord("w1", "Webから", mapOf("wa1" to byteArrayOf(1, 2, 3, 4)))

            sync()

            val memo = db.memoDao().getMemo("w1")!!
            assertEquals("Webから", memo.memo.body)
            assertEquals("WEB", memo.memo.entryPoint)
            assertEquals(4, disk.getValue(memo.attachments.single().path).size)
            assertEquals("PENDING", memo.deliveries.single().status)
            assertEquals(1, scheduler.scheduled.size)

            sync() // the device reports the evaluation and the delivery
            assertTrue(server.memos.getValue("w1").evaluated)
            assertEquals(
                "PENDING",
                server.memos
                    .getValue("w1")
                    .deliveries
                    .single()
                    .status,
            )

            sync() // receiving the same memo again adds nothing
            assertEquals(1, db.deliveryDao().forMemo("w1").size)
            assertEquals(1, scheduler.scheduled.size)
        }

    @Test
    fun theNewerOfTwoEditsStaysOnBothSides() =
        runBlocking {
            val id = capture("最初の本文")
            sync()

            now += 10
            inbox.updateBody(id, "端末で直した")
            server.now = now + 100
            server.webEdit(id, "Webで後から直した")
            sync()

            assertEquals("Webで後から直した", body(id))
            assertEquals("Webで後から直した", server.memos.getValue(id).body)
            sync()
            assertTrue(
                server.requests
                    .last()
                    .changes
                    .isEmpty(),
            )
        }

    @Test
    fun anEditFromTheWebIsDroppedOnceTheSendHasBegun() =
        runBlocking {
            addDestination()
            val id = capture("端末の本文")
            sync()

            inbox.route(id, "dest") // pending now
            server.now = now + 100
            server.webEdit(id, "遅れて届いた編集")
            sync()

            assertEquals("端末の本文", body(id))
            assertEquals("端末の本文", server.memos.getValue(id).body)
            assertEquals(
                "PENDING",
                server.memos
                    .getValue(id)
                    .deliveries
                    .single()
                    .status,
            )
        }

    @Test
    fun aMemoDeletedOnTheDeviceLeavesTheServerWithItsFile() =
        runBlocking {
            val id = capture("消すメモ", file("/files/a.png"))
            sync()
            assertEquals(1, server.files.size)

            inbox.delete(id)
            sync()

            assertTrue(server.visible().isEmpty())
            assertTrue(server.files.isEmpty())
            assertTrue(db.syncDao().tombstones().isEmpty())
        }

    @Test
    fun aMemoPastTheRetentionPeriodStaysOnTheServer() =
        runBlocking {
            val id = capture("古いメモ", file("/files/a.png"))
            db.memoDao().archive(id, now)
            sync()

            now += 31 * DAY
            inbox.releaseArchived(retentionDays = 30, syncing = true)
            assertNull(db.memoDao().getMemo(id))
            assertNull(disk["/files/a.png"])
            assertTrue(db.syncDao().tombstones().isEmpty())
            sync()

            val kept = server.memos.getValue(id)
            assertNull(kept.deletedAt)
            assertEquals("古いメモ", kept.body)
            assertEquals(1, server.files.size)
        }

    @Test
    fun aReleasedMemoComesBackOnlyWhenTheServerChangesIt() =
        runBlocking {
            val id = capture("古いメモ")
            db.memoDao().archive(id, now)
            sync()
            now += 31 * DAY
            inbox.releaseArchived(retentionDays = 30, syncing = true)

            sync()
            assertNull(db.memoDao().getMemo(id))

            server.now = now
            server.webEdit(id, "Webで直した")
            sync()
            assertEquals("Webで直した", body(id))
        }

    @Test
    fun aMemoWithAChangeTheServerHasNotSeenIsNotReleased() =
        runBlocking {
            val id = capture("アーカイブを送れていない")
            sync()
            db.memoDao().archive(id, now)

            now += 31 * DAY
            inbox.releaseArchived(retentionDays = 30, syncing = true)
            assertNotNull(db.memoDao().getMemo(id))

            sync()
            inbox.releaseArchived(retentionDays = 30, syncing = true)
            assertNull(db.memoDao().getMemo(id))
        }

    @Test
    fun aMemoWithAFileTheServerDoesNotHaveIsNotReleased() =
        runBlocking {
            val id = capture("大きい動画", file("/files/big.png", declaredSize = SyncEngine.MAX_ATTACHMENT_BYTES + 1))
            db.memoDao().archive(id, now)
            sync()

            now += 31 * DAY
            inbox.releaseArchived(retentionDays = 30, syncing = true)

            assertNotNull(db.memoDao().getMemo(id))
            assertNotNull(disk["/files/big.png"])
        }

    @Test
    fun deletingAMemoByHandStillReachesTheServer() =
        runBlocking {
            val id = capture("自分で消す")
            db.memoDao().archive(id, now)
            sync()

            inbox.delete(id)
            sync()

            assertNotNull(server.memos.getValue(id).deletedAt)
        }

    @Test
    fun aMemoNeverSyncedLeavesNoTombstone() =
        runBlocking {
            val id = capture("同期の前に消す")
            inbox.delete(id)

            assertTrue(db.syncDao().tombstones().isEmpty())
        }

    @Test
    fun aMemoDeletedOnTheWebLeavesTheDeviceWithItsFile() =
        runBlocking {
            val id = capture("Webで消す", file("/files/a.png"))
            sync()

            server.webDelete(id)
            sync()

            assertNull(db.memoDao().getMemo(id))
            assertFalse(disk.containsKey("/files/a.png"))
            assertTrue(db.syncDao().tombstones().isEmpty())
        }

    @Test
    fun anEditMadeBeforeADeleteOnTheWebDoesNotBringTheMemoBack() =
        runBlocking {
            val id = capture("本文")
            sync()

            server.webDelete(id)
            now += 1_000_000
            inbox.updateBody(id, "削除を知らずに直した")
            sync()

            assertTrue(server.visible().isEmpty())
            assertNull(db.memoDao().getMemo(id))
        }

    @Test
    fun aFileOverTheLimitStaysOnTheDevice() =
        runBlocking {
            val id = capture("大きな添付", file("/files/big.png", declaredSize = SyncEngine.MAX_ATTACHMENT_BYTES + 1))

            sync()

            assertTrue(server.files.isEmpty())
            val attachment =
                server.memos
                    .getValue(id)
                    .attachments
                    .single()
            assertFalse(attachment.stored)
            assertEquals("big.png", attachment.fileName)
            assertTrue(disk.containsKey("/files/big.png"))
        }

    @Test
    fun aFailedSyncKeepsTheMemoAndTheNextOneSendsIt() =
        runBlocking {
            val id = capture("届かないメモ")
            server.failure = "サーバーが失敗を返しました（HTTP 503）。"

            assertEquals(SyncOutcome.Failed("サーバーが失敗を返しました（HTTP 503）。"), engine.run())
            assertEquals("届かないメモ", body(id))
            val failed = engine.observeStatus().first()
            assertEquals("サーバーが失敗を返しました（HTTP 503）。", failed.lastError)
            assertNull(failed.lastSuccessAtMillis)

            server.failure = null
            now += 5
            sync()
            assertEquals(listOf(id), server.visible().map { it.id })
            assertEquals(SyncStatus(now, null), engine.observeStatus().first())
        }

    @Test
    fun resetMakesTheNextSyncSendEverythingAgain() =
        runBlocking {
            val id = capture("本文", file("/files/a.png"))
            sync()
            server.memos.clear()
            server.files.clear()

            engine.reset()
            sync()

            assertEquals(listOf(id), server.visible().map { it.id })
            assertEquals(1, server.files.size)
        }

    private companion object {
        const val DAY = 24L * 60 * 60 * 1000
    }
}
