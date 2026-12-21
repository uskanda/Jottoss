package app.quik.shared.db

import androidx.sqlite.driver.AndroidSQLiteDriver
import androidx.test.core.app.ApplicationProvider
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class QuikDatabaseTest {
    private lateinit var db: QuikDatabase

    @Before
    fun setUp() {
        db = DatabaseFactory.inMemory(ApplicationProvider.getApplicationContext(), AndroidSQLiteDriver())
    }

    @After
    fun tearDown() {
        db.close()
    }

    private fun memo(
        id: String,
        createdAt: Long,
    ) = MemoEntity(id, "body $id", createdAt, "APP", null, evaluated = false, archivedAt = null)

    @Test
    fun memoAndAttachmentsAreSavedTogether() =
        runBlocking {
            val attachment = AttachmentEntity("a1", "m1", "/files/a1.png", "image/png", "a1.png", 10)
            db.memoDao().insertMemoWithAttachments(memo("m1", 1), listOf(attachment))

            val saved = db.memoDao().getMemo("m1")!!
            assertEquals("body m1", saved.memo.body)
            assertEquals(listOf(attachment), saved.attachments)
        }

    @Test
    fun deliveryStatusIsUpdated() =
        runBlocking {
            db.memoDao().insertMemo(memo("m1", 1))
            val pending = DeliveryEntity("d1", "m1", "dest", null, "PENDING", 0, null, null)
            db.deliveryDao().insert(listOf(pending))
            db.deliveryDao().upsert(pending.copy(status = "SENT", attempts = 1, sentAt = 5))

            val updated = db.deliveryDao().get("d1")!!
            assertEquals("SENT", updated.status)
            assertEquals(1, updated.attempts)
        }

    @Test
    fun archivedMemosLeaveTheInbox() =
        runBlocking {
            db.memoDao().insertMemo(memo("old", 1))
            db.memoDao().insertMemo(memo("new", 2))
            db.memoDao().archive("old", archivedAt = 10)

            val inbox = db.memoDao().observeInbox().first()
            val archive = db.memoDao().observeArchive().first()
            assertEquals(listOf("new"), inbox.map { it.memo.id })
            assertEquals(listOf("old"), archive.map { it.memo.id })
        }

    @Test
    fun deletingAMemoDeletesItsAttachmentsAndDeliveries() =
        runBlocking {
            db.memoDao().insertMemoWithAttachments(
                memo("m1", 1),
                listOf(AttachmentEntity("a1", "m1", "/p", "image/png", "p.png", 1)),
            )
            db.deliveryDao().insert(listOf(DeliveryEntity("d1", "m1", "dest", null, "FAILED", 5, "503", null)))
            db.memoDao().deleteMemo("m1")

            assertNull(db.memoDao().getMemo("m1"))
            assertTrue(db.deliveryDao().forMemo("m1").isEmpty())
        }
}
