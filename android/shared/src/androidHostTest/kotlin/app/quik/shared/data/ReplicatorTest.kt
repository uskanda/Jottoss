package app.quik.shared.data

import androidx.sqlite.driver.AndroidSQLiteDriver
import androidx.test.core.app.ApplicationProvider
import app.quik.shared.db.AttachmentEntity
import app.quik.shared.db.DatabaseFactory
import app.quik.shared.db.MemoEntity
import app.quik.shared.db.OutboxEntity
import app.quik.shared.db.OutboxKind
import app.quik.shared.db.QuikDatabase
import app.quik.shared.inbox.StoredFile
import app.quik.shared.model.EntryPoint
import app.quik.shared.sync.ApiFailure
import app.quik.shared.task.SearchStore
import app.quik.shared.task.TaskStatus
import app.quik.shared.task.TodayStore
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertArrayEquals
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

/** The device writes to the server directly, keeps what it cannot send, and holds a copy to read offline. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class ReplicatorTest {
    private lateinit var db: QuikDatabase
    private val server = FakeJottossApi()
    private var configured = true
    private val disk = mutableMapOf<String, ByteArray>()
    private val files =
        object : AttachmentFiles {
            override fun read(path: String) = disk[path]

            override fun remove(path: String) {
                disk.remove(path)
            }

            override fun release(
                path: String,
                attachmentId: String,
            ) {
                disk.remove(path)
            }
        }
    private var now = 1_000L
    private var nextId = 0
    private lateinit var replicator: Replicator
    private lateinit var memos: MemoStore
    private lateinit var today: TodayStore

    @Before
    fun setUp() {
        db = DatabaseFactory.inMemory(ApplicationProvider.getApplicationContext(), AndroidSQLiteDriver())
        val api = { server.takeIf { configured } }
        replicator = Replicator(db, files, { now }, api)
        // Sending is awaited in the tests, so [send] does nothing and the tests call flush.
        memos = MemoStore(db, replicator, { now }, { "id${nextId++}" }, files, send = {}, newTaskId = { "task${nextId++}" })
        today = TodayStore(db, replicator, api, { now }, { "task${nextId++}" }, send = {})
    }

    @After
    fun tearDown() {
        db.close()
    }

    private suspend fun outbox() = db.outboxDao().all()

    @Test
    fun aMemoGoesToTheServerWithItsFileTimeAndEntryPoint() =
        runBlocking {
            disk["/files/a.png"] = byteArrayOf(1, 2)
            val id = memos.capture("見積", EntryPoint.SHARE, "com.example", listOf(StoredFile("/files/a.png", "image/png", "a.png", 2)))

            assertEquals(FlushOutcome.Done, replicator.flush())

            val sent = server.memos.getValue(id)
            assertEquals("見積", sent.body)
            assertEquals("SHARE", sent.entryPoint)
            assertEquals(1_000L, sent.createdAt)
            assertArrayEquals(byteArrayOf(1, 2), server.files.getValue(sent.attachments.single().id))
            assertTrue(outbox().isEmpty())
            assertTrue(
                db
                    .memoDao()
                    .getMemo(id)!!
                    .attachments
                    .single()
                    .remote,
            )
        }

    @Test
    fun aSentFileMovesToTheCacheAndAFileTooLargeStaysOnTheDevice() =
        runBlocking {
            disk["/files/a.png"] = byteArrayOf(1)
            disk["/files/big.mp4"] = byteArrayOf(2)
            val small = memos.capture("", EntryPoint.SHARE, null, listOf(StoredFile("/files/a.png", "image/png", "a.png", 1)))
            val big =
                memos.capture(
                    "",
                    EntryPoint.SHARE,
                    null,
                    listOf(StoredFile("/files/big.mp4", "video/mp4", "big.mp4", Replicator.MAX_ATTACHMENT_BYTES + 1)),
                )

            assertEquals(FlushOutcome.Done, replicator.flush())

            // The memo API takes no file it does not get, so a memo of only a large file goes by the old sync.
            assertFalse(
                server.memos
                    .getValue(big)
                    .attachments
                    .single()
                    .stored,
            )
            assertTrue("/files/big.mp4" in disk)
            val sent =
                db
                    .memoDao()
                    .getMemo(small)!!
                    .attachments
                    .single()
            assertNull(sent.path)
            assertFalse("/files/a.png" in disk)
            assertTrue(outbox().isEmpty())
        }

    @Test
    fun aTaskKeepsHowItRepeats() =
        runBlocking {
            server.tasks["t1"] = server.task("t1", "仏花を買う").copy(recurrenceLabel = "毎月19日")
            replicator.pull()

            val shown = today.state.first().tasks
            assertEquals("毎月19日", shown.single().recurrenceLabel)
        }

    @Test
    fun aRefusedTaskChangeDoesNotHoldBackTheList() =
        runBlocking {
            server.task("t1", "牛乳")
            replicator.pull()
            server.refused += "patchTask"
            today.complete("t1")
            replicator.flush()
            server.refused.clear()

            server.task("t2", "パン")
            replicator.refresh()

            assertTrue(outbox().single().failed)
            assertEquals(
                setOf("t1", "t2"),
                today.state
                    .first()
                    .tasks
                    .map { it.id }
                    .toSet(),
            )
        }

    @Test
    fun aRefusedMemoToTaskHoldsBackChangesToTheNewTask() =
        runBlocking {
            server.memo("m1", "牛乳を買う")
            replicator.pull()
            server.refused += "memoToTask"
            val taskId = memos.toTask("m1")!!
            today.complete(taskId)

            replicator.flush()

            assertFalse("patchTask" in server.calls)
            assertEquals(listOf(OutboxKind.MEMO_TO_TASK, OutboxKind.PATCH_TASK), outbox().map { it.kind })
        }

    @Test
    fun theStandingSaysWhetherAMemoReachedTheServer() =
        runBlocking {
            val other = memos.capture("別のメモ", EntryPoint.APP, null, emptyList())
            server.failure = ApiFailure.OFFLINE
            val id = memos.capture("買う", EntryPoint.APP, null, emptyList())
            replicator.flush()
            assertEquals(Standing.WAITING, replicator.standing(listOf(id)))

            configured = false
            assertEquals(Standing.NOT_CONFIGURED, replicator.standing(listOf(id)))

            configured = true
            server.failure = null
            replicator.flush()
            assertEquals(Standing.SENT, replicator.standing(listOf(id, other)))

            server.refused += "editMemo"
            memos.updateBody(id, "牛乳を買う")
            replicator.flush()
            assertEquals(Standing.REFUSED, replicator.standing(listOf(id)))
            assertEquals(Standing.SENT, replicator.standing(listOf(other)))
            assertEquals(Standing.GONE, replicator.standing(listOf("never-saved")))
        }

    @Test
    fun whileOfflineChangesWaitOnTheDeviceAndGoOutInOrderLater() =
        runBlocking {
            server.failure = ApiFailure.OFFLINE
            val id = memos.capture("買う", EntryPoint.APP, null, emptyList())
            memos.updateBody(id, "牛乳を買う")
            memos.setArchived(id, true)

            val stopped = replicator.flush()
            assertTrue(stopped is FlushOutcome.Stopped)
            // The copy shows the change at once; the create and the edit go out as one request.
            val local = db.memoDao().getMemo(id)!!.memo
            assertEquals("牛乳を買う", local.body)
            assertNotNull(local.archivedAt)
            assertEquals(listOf(OutboxKind.CREATE_MEMO, OutboxKind.ARCHIVE_MEMO), outbox().map { it.kind })
            assertTrue(replicator.observeStatus().first().offline)

            server.failure = null
            assertEquals(FlushOutcome.Done, replicator.refresh())
            assertEquals("牛乳を買う", server.memos.getValue(id).body)
            assertNotNull(server.memos.getValue(id).archivedAt)
            assertTrue(outbox().isEmpty())
            assertFalse(replicator.observeStatus().first().offline)
        }

    @Test
    fun aRefusedChangeWaitsForTheUserAndHoldsBackLaterOnesOfTheSameMemo() =
        runBlocking {
            val first = server.memo("m1", "一つ目")
            server.memo("m2", "二つ目")
            replicator.pull()
            server.refused += "editMemo"

            memos.updateBody(first.id, "直した")
            memos.setArchived(first.id, true)
            memos.delete("m2")
            assertEquals(FlushOutcome.Done, replicator.flush())

            // The edit was refused, so the archive of the same memo waits; the other memo's deletion went out.
            assertNotNull(server.memos.getValue("m2").deletedAt)
            val waiting = outbox()
            assertEquals(listOf(OutboxKind.EDIT_MEMO, OutboxKind.ARCHIVE_MEMO), waiting.map { it.kind })
            assertTrue(waiting.first().failed)
            assertFalse(waiting.last().failed)

            server.refused.clear()
            replicator.retry(waiting.first().seq)
            assertEquals("直した", server.memos.getValue("m1").body)
            assertTrue(outbox().isEmpty())
        }

    @Test
    fun discardingARefusedChangePutsTheServersVersionBack() =
        runBlocking {
            server.memo("m1", "サーバーの本文")
            replicator.pull()
            server.refused += "editMemo"
            memos.updateBody("m1", "端末の本文")
            replicator.flush()

            server.refused.clear()
            replicator.discard(outbox().single().seq)

            assertEquals(
                "サーバーの本文",
                db
                    .memoDao()
                    .getMemo("m1")!!
                    .memo.body,
            )
            assertTrue(outbox().isEmpty())
        }

    @Test
    fun theOneTimePushAfterTheUpdateKeepsTheNewerSide() =
        runBlocking {
            server.put(server.memo("m1", "サーバーで直した").copy(updatedAt = 50))
            db.memoDao().upsertMemo(MemoEntity("m1", "古い本文", 1, "APP", null, null, updatedAt = 10))
            db.memoDao().upsertMemo(MemoEntity("m2", "端末だけのメモ", 2, "SHARE", null, null, updatedAt = 2))
            disk["/files/b.png"] = byteArrayOf(7)
            db.memoDao().insertAttachments(listOf(AttachmentEntity("b1", "m2", "/files/b.png", "image/png", "b.png", 1)))
            listOf("m1", "m2").forEach {
                db.outboxDao().insert(OutboxEntity(kind = OutboxKind.LEGACY_PUSH, targetId = it, payload = "", createdAt = 0))
            }

            assertEquals(FlushOutcome.Done, replicator.refresh())

            assertEquals("端末だけのメモ", server.memos.getValue("m2").body)
            assertArrayEquals(byteArrayOf(7), server.files.getValue("b1"))
            // The server's newer body comes back to the device.
            assertEquals(
                "サーバーで直した",
                db
                    .memoDao()
                    .getMemo("m1")!!
                    .memo.body,
            )
            assertTrue(outbox().isEmpty())
        }

    @Test
    fun thePullKeepsTheDevicesSideOfMemosWithChangesWaiting() =
        runBlocking {
            server.memo("m1", "元", tags = listOf("家"))
            replicator.pull()
            assertEquals(
                "家",
                db
                    .memoDao()
                    .getMemo("m1")!!
                    .memo.tags,
            )

            server.failure = ApiFailure.OFFLINE
            memos.updateBody("m1", "端末で直した")
            replicator.flush()
            server.failure = null
            server.put(server.memos.getValue("m1").copy(body = "サーバーで直した", updatedAt = 99))
            // Only the pull: the edit is still waiting.
            replicator.pull()

            assertEquals(
                "端末で直した",
                db
                    .memoDao()
                    .getMemo("m1")!!
                    .memo.body,
            )
        }

    @Test
    fun aMemoBecomesATaskOfflineAndTheTaskKeepsItsId() =
        runBlocking {
            server.memo("m1", "牛乳を買う\nいつもの")
            replicator.pull()
            server.failure = ApiFailure.OFFLINE

            val taskId = memos.toTask("m1")!!
            replicator.flush()

            val shown = today.state.first()
            assertEquals(listOf("牛乳を買う"), shown.tasks.map { it.title })
            assertTrue(taskId in shown.unsent)
            assertNotNull(
                db
                    .memoDao()
                    .getMemo("m1")!!
                    .memo.archivedAt,
            )

            server.failure = null
            replicator.refresh()
            assertEquals(
                taskId,
                server.tasks.values
                    .single()
                    .id,
            )
            assertNotNull(server.memos.getValue("m1").archivedAt)
            assertEquals(
                listOf(taskId),
                today.state
                    .first()
                    .tasks
                    .map { it.id },
            )
        }

    @Test
    fun tasksAddedAndDoneOfflineReachTheServer() =
        runBlocking {
            server.task("t1", "請求書")
            replicator.pull()
            server.failure = ApiFailure.OFFLINE

            val added = today.add("電話する")
            today.complete("t1")
            replicator.flush()
            assertEquals(
                listOf("電話する"),
                today.state
                    .first()
                    .tasks
                    .map { it.title },
            )

            server.failure = null
            replicator.refresh()
            assertEquals(TaskStatus.DONE, server.tasks.getValue("t1").status)
            assertEquals("電話する", server.tasks.getValue(added).title)
            assertEquals(
                listOf(added),
                today.state
                    .first()
                    .tasks
                    .map { it.id },
            )
        }

    @Test
    fun aMemoDeletedBeforeItWasSentNeverReachesTheServer() =
        runBlocking {
            server.failure = ApiFailure.OFFLINE
            val id = memos.capture("やっぱりいらない", EntryPoint.APP, null, emptyList())
            memos.delete(id)
            server.failure = null
            replicator.flush()

            assertNull(server.memos[id])
            assertTrue(server.calls.none { it == "createMemo" || it == "deleteMemo" })
            assertNull(db.memoDao().getMemo(id))
        }

    @Test
    fun aMemoDeletedOnTheServerLeavesTheDevice() =
        runBlocking {
            server.memo("m1", "消される")
            replicator.pull()
            server.put(server.memos.getValue("m1").copy(deletedAt = 9))
            replicator.pull()

            assertNull(db.memoDao().getMemo("m1"))
        }

    @Test
    fun searchUsesTheCopyWhileTheServerIsOutOfReach() =
        runBlocking {
            server.memo("m1", "牛乳のメモ")
            server.task("t1", "牛乳を買う")
            replicator.pull()
            val search = SearchStore({ server }, db)

            search.search("牛乳")
            assertFalse(search.state.value.fromDevice)
            assertEquals(
                2,
                search.state.value.hits!!
                    .size,
            )

            server.failure = ApiFailure.OFFLINE
            search.search("牛乳")
            assertTrue(search.state.value.fromDevice)
            assertEquals(
                2,
                search.state.value.hits!!
                    .size,
            )
        }

    @Test
    fun forgettingTheServerClearsTheCopyAndTheOutbox() =
        runBlocking {
            server.memo("m1", "本文")
            server.task("t1", "タスク")
            replicator.pull()
            server.failure = ApiFailure.OFFLINE
            memos.capture("未送信", EntryPoint.APP, null, emptyList())

            replicator.forget()

            assertTrue(
                db
                    .memoDao()
                    .observeInbox()
                    .first()
                    .isEmpty(),
            )
            assertTrue(
                today.state
                    .first()
                    .tasks
                    .isEmpty(),
            )
            assertTrue(outbox().isEmpty())
        }

    @Test
    fun withoutAServerNothingIsSentAndTheMemoStays() =
        runBlocking {
            configured = false
            val id = memos.capture("メモ", EntryPoint.WIDGET, null, emptyList())

            assertEquals(FlushOutcome.NotConfigured, replicator.flush())
            assertNotNull(db.memoDao().getMemo(id))
            assertEquals(1, outbox().size)
        }
}
