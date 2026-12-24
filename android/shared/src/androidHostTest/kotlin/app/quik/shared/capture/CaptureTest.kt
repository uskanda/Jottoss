package app.quik.shared.capture

import android.content.Context
import android.net.Uri
import androidx.test.core.app.ApplicationProvider
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class CaptureTest {
    private val context: Context = ApplicationProvider.getApplicationContext()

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
}
