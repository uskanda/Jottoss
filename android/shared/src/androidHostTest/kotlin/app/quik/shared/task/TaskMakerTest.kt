package app.quik.shared.task

import androidx.sqlite.driver.AndroidSQLiteDriver
import androidx.test.core.app.ApplicationProvider
import app.quik.shared.db.DatabaseFactory
import app.quik.shared.db.DeliveryEntity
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
import app.quik.shared.sync.AttachmentFiles
import app.quik.shared.sync.FakeSyncServer
import app.quik.shared.sync.SyncEngine
import app.quik.shared.sync.SyncException
import app.quik.shared.sync.SyncOutcome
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

/** 「ToDoとして保存」 and 「ToDoにする」 with the device's real database, a sync server and a task server. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class TaskMakerTest {
    private lateinit var db: QuikDatabase
    private lateinit var inbox: InboxService
    private lateinit var maker: TaskMaker
    private val syncServer = FakeSyncServer()
    private val api = FakeTaskApi()
    private var syncs = 0
    private var now = 1_000L
    private var nextId = 0
    private val noFiles =
        object : AttachmentFiles {
            override fun read(path: String) = byteArrayOf(1)

            override fun write(
                fileName: String,
                data: ByteArray,
            ) = "/synced/$fileName"

            override fun remove(path: String) = Unit
        }

    @Before
    fun setUp() {
        db = DatabaseFactory.inMemory(ApplicationProvider.getApplicationContext(), AndroidSQLiteDriver())
        inbox = InboxService(db, { now }, { "id${nextId++}" }, RecordingScheduler(), RecordingNotifier())
        val engine = SyncEngine(db, inbox, noFiles, { now }, api = { syncServer })
        maker =
            TaskMaker(
                inbox,
                api,
                sync = {
                    syncs++
                    engine.run().also { syncServer.memos.forEach { (id, memo) -> api.memos[id] = memo.body } }
                },
                newId = { "task${nextId++}" },
            )
    }

    @After
    fun tearDown() {
        db.close()
    }

    private suspend fun memo(body: String): String {
        val id = inbox.capture(body, EntryPoint.APP, null, emptyList())
        inbox.evaluate(id)
        return id
    }

    private suspend fun delivery(
        memoId: String,
        status: String,
    ) = db.deliveryDao().insert(listOf(DeliveryEntity("d-$status", memoId, "dest", null, status, 0, null, null)))

    private suspend fun stored(id: String) = db.memoDao().getMemo(id)!!

    /** Sends every memo of the app somewhere at once, so a memo the rules ran on has a delivery. */
    private suspend fun ruleForEveryMemo() {
        val config = ConditionCodec.json.encodeToString(DestinationConfig.serializer(), DestinationConfig.Webhook("https://example.com"))
        db.destinationDao().upsert(DestinationEntity("dest", "ノート", config, null, false))
        val conditions = ConditionCodec.encode(listOf(Condition.EntryPointIs(EntryPoint.APP)))
        db.ruleDao().upsert(RuleEntity("rule", "全部", true, 0, conditions, "dest", SendMode.AUTO.name, false))
    }

    @Test
    fun textSavedAsATaskLeavesNoMemo() =
        runBlocking {
            val outcome = maker.save("牛乳を買う\n2本", EntryPoint.APP)

            val task = (outcome as SaveOutcome.AsTask).task
            assertEquals("牛乳を買う", task.title)
            assertEquals("牛乳を買う\n2本", task.memo)
            assertTrue(db.memoDao().allMemos().isEmpty())
        }

    @Test
    fun textThatCannotBecomeATaskIsAnOrdinaryMemo() =
        runBlocking {
            ruleForEveryMemo()
            for (failure in listOf(TaskFailure.OFFLINE, TaskFailure.NOT_CONFIGURED, TaskFailure.AUTH, TaskFailure.SERVER)) {
                api.failure = failure
                val outcome = maker.save(" 牛乳を買う ", EntryPoint.APP) as SaveOutcome.AsMemo

                assertEquals(failure, outcome.cause.failure)
                val memo = stored(outcome.memoId)
                assertEquals("牛乳を買う", memo.memo.body)
                assertEquals("APP", memo.memo.entryPoint)
                assertEquals(1, memo.deliveries.size)
            }
        }

    @Test
    fun aTaskWithImagesPointsToTheMemoThatHoldsThem() =
        runBlocking {
            ruleForEveryMemo()
            val image = StoredFile("/files/a.png", "image/png", "a.png", 1)
            val outcome = maker.save("これを返品する", EntryPoint.APP, listOf(image))

            assertEquals("これを返品する", (outcome as SaveOutcome.AsTask).task.title)
            val memo = db.memoDao().allMemos().single()
            assertEquals(1, memo.attachments.size)
            assertNotNull(memo.memo.archivedAt)
            // It is a task now: the rules must not send it anywhere, now or after a restart.
            assertTrue(memo.deliveries.isEmpty())
            inbox.evaluatePending(createdBefore = Long.MAX_VALUE)
            assertTrue(stored(memo.memo.id).deliveries.isEmpty())
        }

    @Test
    fun aTaskWithImagesThatFailsStaysAsAMemoInTheInbox() =
        runBlocking {
            ruleForEveryMemo()
            api.failure = TaskFailure.OFFLINE
            val image = StoredFile("/files/a.png", "image/png", "a.png", 1)
            val outcome = maker.save("これを返品する", EntryPoint.APP, listOf(image)) as SaveOutcome.AsMemo

            val memo = stored(outcome.memoId)
            assertNull(memo.memo.archivedAt)
            assertEquals(1, memo.deliveries.size)
            assertEquals(1, db.memoDao().allMemos().size)
        }

    @Test
    fun aMemoIsSyncedFirstAndThenArchived() =
        runBlocking {
            val id = memo("牛乳を買う")
            now = 5_000

            val done = maker.fromMemo(id) as ConvertOutcome.Done

            assertEquals("牛乳を買う", done.task.title)
            assertTrue(done.created)
            assertTrue(done.archived)
            assertEquals(1, syncs)
            assertEquals(5_000L, stored(id).memo.archivedAt)
        }

    @Test
    fun aSyncedMemoIsNotSyncedAgainAndASecondPressFindsTheFirstTask() =
        runBlocking {
            val id = memo("牛乳を買う")
            val first = maker.fromMemo(id) as ConvertOutcome.Done
            val second = maker.fromMemo(id) as ConvertOutcome.Done

            assertFalse(second.created)
            assertEquals(first.task.id, second.task.id)
            assertEquals(1, api.tasks.size)
        }

    @Test
    fun aMemoStaysInTheInboxWhenItCannotBecomeATask() =
        runBlocking {
            val id = memo("牛乳を買う")
            syncServer.failure = "サーバーが失敗を返しました（HTTP 503）。"
            val failed = maker.fromMemo(id) as ConvertOutcome.Failed
            assertEquals(TaskFailure.SERVER, failed.cause.failure)
            assertTrue(api.tasks.isEmpty())

            syncServer.failure = null
            api.failure = TaskFailure.OFFLINE
            assertEquals(TaskFailure.OFFLINE, (maker.fromMemo(id) as ConvertOutcome.Failed).cause.failure)
            assertNull(stored(id).memo.archivedAt)
        }

    @Test
    fun aSyncThatCannotReachTheServerCountsAsOffline() =
        runBlocking {
            val id = memo("牛乳を買う")
            val offline = TaskMaker(inbox, api, { SyncOutcome.Failed("通信できない", offline = true) }, { "t" })
            assertEquals(TaskFailure.OFFLINE, (offline.fromMemo(id) as ConvertOutcome.Failed).cause.failure)

            val unreachable =
                object : app.quik.shared.sync.SyncApi by syncServer {
                    override suspend fun sync(request: app.quik.shared.sync.SyncRequest) = throw SyncException("通信できない", offline = true)
                }
            val outcome = SyncEngine(db, inbox, noFiles, { now }, api = { unreachable }).run()
            assertEquals(SyncOutcome.Failed("通信できない", offline = true), outcome)
        }

    @Test
    fun aMemoWithASendUnderWayStaysAndOneWaitingForAConfirmationIsLetGo() =
        runBlocking {
            val sending = memo("送信中")
            delivery(sending, "PENDING")
            assertFalse((maker.fromMemo(sending) as ConvertOutcome.Done).archived)
            assertNull(stored(sending).memo.archivedAt)
            assertEquals(1, stored(sending).deliveries.size)

            val asking = memo("確認待ち")
            delivery(asking, "AWAITING_CONFIRMATION")
            assertTrue((maker.fromMemo(asking) as ConvertOutcome.Done).archived)
            assertTrue(stored(asking).deliveries.isEmpty())
        }

    @Test
    fun aDeletedMemoIsReportedAsGone() =
        runBlocking {
            assertEquals(ConvertOutcome.Gone, maker.fromMemo("no-such-memo"))
        }
}
