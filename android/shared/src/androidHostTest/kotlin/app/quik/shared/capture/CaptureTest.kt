package app.quik.shared.capture

import android.content.Context
import android.net.Uri
import androidx.sqlite.driver.AndroidSQLiteDriver
import androidx.test.core.app.ApplicationProvider
import app.quik.shared.db.DatabaseFactory
import app.quik.shared.db.QuikDatabase
import app.quik.shared.inbox.InboxService
import app.quik.shared.model.EntryPoint
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class CaptureTest {
    private val context: Context = ApplicationProvider.getApplicationContext()
    private lateinit var db: QuikDatabase
    private var nextId = 0

    @Before
    fun setUp() {
        db = DatabaseFactory.inMemory(context, AndroidSQLiteDriver())
    }

    @After
    fun tearDown() {
        db.close()
    }

    private fun service() =
        InboxService(
            db,
            clock = { 1_000L },
            ids = { "id${nextId++}" },
            scheduler =
                app.quik.shared.inbox
                    .RecordingScheduler(),
            notifier =
                app.quik.shared.inbox
                    .RecordingNotifier(),
        )

    @Test
    fun copiedImageSurvivesTheOriginalsDeletion() =
        runBlocking {
            val original = File(context.cacheDir, "photo.png").apply { writeBytes(byteArrayOf(1, 2, 3)) }
            val stored = AttachmentStore(context).copy(Uri.fromFile(original))
            assertTrue(original.delete())

            val copy = File(stored.path)
            assertTrue(copy.exists())
            assertTrue(copy.path.startsWith(context.filesDir.path))
            assertArrayEquals(byteArrayOf(1, 2, 3), copy.readBytes())
            assertEquals("image/png", stored.mimeType)
            assertEquals("photo.png", stored.fileName)
            assertEquals(3L, stored.sizeBytes)
        }

    @Test
    fun captureRecordsEntryPointSourceAppAndAttachments() =
        runBlocking {
            val original = File(context.cacheDir, "doc.pdf").apply { writeBytes(byteArrayOf(9)) }
            val stored = AttachmentStore(context).copy(Uri.fromFile(original))

            val id = service().capture("見積", EntryPoint.SHARE, "com.example.browser", listOf(stored))

            val saved = db.memoDao().getMemo(id)!!
            assertEquals("SHARE", saved.memo.entryPoint)
            assertEquals("com.example.browser", saved.memo.sourceApp)
            assertEquals(1_000L, saved.memo.createdAt)
            assertFalse(saved.memo.evaluated)
            assertEquals(listOf("application/pdf"), saved.attachments.map { it.mimeType })
        }
}
