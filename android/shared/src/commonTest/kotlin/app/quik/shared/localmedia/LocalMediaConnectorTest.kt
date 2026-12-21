package app.quik.shared.localmedia

import app.quik.shared.delivery.SendResult
import app.quik.shared.model.Attachment
import app.quik.shared.model.ConditionCodec
import app.quik.shared.model.Delivery
import app.quik.shared.model.DeliveryStatus
import app.quik.shared.model.DestinationConfig
import app.quik.shared.model.EntryPoint
import app.quik.shared.model.Memo
import app.quik.shared.model.Secrets
import app.quik.shared.settings.secretNames
import kotlinx.coroutines.test.runTest
import kotlinx.io.IOException
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertTrue

class LocalMediaConnectorTest {
    private val memo = Memo("memo-1", "本文", 1_700_000_000_000, EntryPoint.SHARE, null, true)
    private val image = Attachment("a1", "memo-1", "/files/a1.png", "image/png", "a1.png", 3)
    private val video = Attachment("a2", "memo-1", "/files/a2.mp4", "video/mp4", "a2.mp4", 4)
    private val pdf = Attachment("a3", "memo-1", "/files/a3.pdf", "application/pdf", "a3.pdf", 5)
    private val delivery = Delivery("delivery-1", "memo-1", "dest", null, DeliveryStatus.PENDING)
    private val config = DestinationConfig.LocalMedia("Quik")

    private data class Saved(
        val kind: MediaKind,
        val folder: String,
        val fileName: String,
        val mimeType: String,
        val size: Int,
    )

    private class FakeLibrary : MediaLibrary {
        override var supported = true
        var failing = false
        val saved = mutableListOf<Saved>()

        override suspend fun save(
            kind: MediaKind,
            folder: String,
            fileName: String,
            mimeType: String,
            bytes: ByteArray,
        ) {
            if (failing) throw IOException("no space left")
            saved += Saved(kind, folder, fileName, mimeType, bytes.size)
        }
    }

    private val library = FakeLibrary()
    private val read = mutableListOf<String>()
    private val connector =
        LocalMediaConnector(
            { path ->
                read += path
                ByteArray(path.length)
            },
            library,
        )

    @Test
    fun imagesAndVideosGoToTheirFoldersAndTheRestStays() =
        runTest {
            val result = connector.send(delivery, memo, listOf(image, pdf, video), config, Secrets())

            assertIs<SendResult.Success>(result)
            assertEquals(
                listOf(
                    Saved(MediaKind.IMAGE, "Quik", "a1.png", "image/png", "/files/a1.png".length),
                    Saved(MediaKind.VIDEO, "Quik", "a2.mp4", "video/mp4", "/files/a2.mp4".length),
                ),
                library.saved,
            )
            assertEquals(listOf("/files/a1.png", "/files/a2.mp4"), read)
        }

    @Test
    fun theFolderNameComesFromTheDestination() =
        runTest {
            connector.send(delivery, memo, listOf(image), DestinationConfig.LocalMedia("X の画像"), Secrets())

            assertEquals("X の画像", library.saved.single().folder)
        }

    @Test
    fun aMemoWithoutImagesOrVideosFailsForGood() =
        runTest {
            val result = connector.send(delivery, memo, listOf(pdf), config, Secrets())

            assertIs<SendResult.Permanent>(result)
            assertTrue("画像" in result.reason && "動画" in result.reason, result.reason)
            assertTrue(library.saved.isEmpty())
        }

    @Test
    fun aFailedWriteIsRetried() =
        runTest {
            library.failing = true

            assertIs<SendResult.Retryable>(connector.send(delivery, memo, listOf(image), config, Secrets()))
        }

    @Test
    fun aDeviceThatCannotSaveFailsForGoodWithoutReadingFiles() =
        runTest {
            library.supported = false

            assertIs<SendResult.Permanent>(connector.send(delivery, memo, listOf(image), config, Secrets()))
            assertTrue(read.isEmpty())
        }

    @Test
    fun theConfigReadsBackFromJsonAndHasNoSecret() {
        val text = ConditionCodec.json.encodeToString(DestinationConfig.serializer(), config)

        assertTrue("\"type\":\"localMedia\"" in text, text)
        assertEquals(config, ConditionCodec.json.decodeFromString(DestinationConfig.serializer(), text))
        assertEquals(emptyList(), config.secretNames())
    }

    @Test
    fun blankNamesAndFolderNamesThatArePathsAreRejected() {
        assertEquals(emptyList(), validateLocalMedia("端末", "Quik"))
        assertEquals(listOf(LocalMediaError.BlankName, LocalMediaError.BlankFolderName), validateLocalMedia(" ", ""))
        listOf("a/b", "a\\b", "..", ".hidden", "a:b").forEach {
            assertEquals(listOf(LocalMediaError.InvalidFolderName), validateLocalMedia("端末", it), it)
        }
    }
}
