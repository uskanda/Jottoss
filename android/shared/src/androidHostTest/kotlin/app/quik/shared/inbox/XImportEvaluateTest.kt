package app.quik.shared.inbox

import androidx.sqlite.driver.AndroidSQLiteDriver
import androidx.test.core.app.ApplicationProvider
import app.quik.shared.db.DatabaseFactory
import app.quik.shared.db.DestinationEntity
import app.quik.shared.db.QuikDatabase
import app.quik.shared.db.RuleEntity
import app.quik.shared.model.Condition
import app.quik.shared.model.ConditionCodec
import app.quik.shared.model.ContentKind
import app.quik.shared.model.DestinationConfig
import app.quik.shared.model.EntryPoint
import app.quik.shared.model.SendMode
import app.quik.shared.xpost.XDownload
import app.quik.shared.xpost.XFailure
import app.quik.shared.xpost.XImport
import app.quik.shared.xpost.XImportScheduler
import app.quik.shared.xpost.XMedia
import app.quik.shared.xpost.XMediaDownloader
import app.quik.shared.xpost.XPost
import app.quik.shared.xpost.XPostReader
import app.quik.shared.xpost.XReadResult
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** x-post-media spec: a post's media and links join the memo before the rules run, and a failure never loses the memo. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class XImportEvaluateTest {
    private class FakeReader : XPostReader {
        val asked = mutableListOf<String>()
        var answers = mutableMapOf<String, XReadResult>()

        override suspend fun read(id: String): XReadResult {
            asked += id
            return answers[id] ?: XReadResult.Unavailable(XFailure.PERMANENT, "ポストを読めない")
        }
    }

    private class FakeDownloader : XMediaDownloader {
        val asked = mutableListOf<String>()
        var answers = mutableMapOf<String, XDownload>()

        override suspend fun download(media: XMedia): XDownload {
            asked += media.key
            return answers[media.key] ?: XDownload.Got(ByteArray(3) { 7 }, "${media.key}.jpg", "image/jpeg")
        }
    }

    private class RecordingXScheduler : XImportScheduler {
        val scheduled = mutableListOf<String>()
        val cancelled = mutableListOf<String>()

        override fun schedule(memoId: String) {
            scheduled += memoId
        }

        override fun cancel(memoId: String) {
            cancelled += memoId
        }
    }

    private lateinit var db: QuikDatabase
    private val scheduler = RecordingScheduler()
    private val reader = FakeReader()
    private val downloader = FakeDownloader()
    private val retries = RecordingXScheduler()
    private val disk = mutableMapOf<String, ByteArray>()
    private var nextId = 0
    private lateinit var service: InboxService

    private val photoA = XMedia("3_a", video = false, urls = listOf("https://pbs.twimg.com/media/A.jpg"))
    private val photoB = XMedia("3_b", video = false, urls = listOf("https://pbs.twimg.com/media/B.jpg"))
    private val clip = XMedia("7_v", video = true, urls = listOf("https://video.twimg.com/high.mp4"))
    private val url = "https://x.com/someone/status/123"

    @Before
    fun setUp() {
        db = DatabaseFactory.inMemory(ApplicationProvider.getApplicationContext(), AndroidSQLiteDriver())
        service =
            InboxService(
                db,
                clock = { 1_000L },
                ids = { "id${nextId++}" },
                scheduler = scheduler,
                notifier = RecordingNotifier(),
                files = { disk.remove(it) },
                x =
                    XImport(
                        reader = reader,
                        downloader = downloader,
                        files = { fileName, data -> "/files/${disk.size}-$fileName".also { disk[it] = data } },
                        scheduler = retries,
                    ),
            )
    }

    @After
    fun tearDown() {
        db.close()
    }

    private fun post(
        id: String = "123",
        media: List<XMedia> = emptyList(),
        links: List<String> = emptyList(),
    ) {
        reader.answers[id] = XReadResult.Read(XPost(id, media, links))
    }

    private suspend fun capture(body: String) = service.capture(body, EntryPoint.SHARE, null, emptyList())

    private suspend fun memo(id: String) = db.memoDao().getMemo(id)!!

    private suspend fun ruleFor(
        kind: ContentKind,
        mode: SendMode = SendMode.AUTO,
    ) {
        val config = ConditionCodec.json.encodeToString(DestinationConfig.serializer(), DestinationConfig.GoogleDrive("Quik"))
        db.destinationDao().upsert(DestinationEntity("dest", "Drive", config, null, false))
        val conditions = ConditionCodec.encode(listOf(Condition.KindIs(kind)))
        db.ruleDao().upsert(RuleEntity("rule", "動画", true, 0, conditions, "dest", mode.name, false))
    }

    @Test
    fun photosOfThePostBecomeAttachmentsOfTheMemo() =
        runBlocking {
            post(media = listOf(photoA, photoB))
            val id = capture(url)

            assertTrue(service.evaluate(id))

            val details = memo(id)
            assertEquals(listOf("123"), reader.asked)
            assertEquals(listOf("$id-x-3_a", "$id-x-3_b"), details.attachments.map { it.id })
            assertEquals(listOf("3_a.jpg", "3_b.jpg"), details.attachments.map { it.fileName })
            assertEquals(listOf("image/jpeg", "image/jpeg"), details.attachments.map { it.mimeType })
            assertEquals(listOf(3L, 3L), details.attachments.map { it.sizeBytes })
            assertTrue(details.attachments.all { disk.containsKey(it.path) })
            assertTrue(details.memo.evaluated)
            assertEquals(url, details.memo.body)
        }

    @Test
    fun aVideoIsImportedBeforeTheRulesRun() =
        runBlocking {
            ruleFor(ContentKind.VIDEO)
            post(media = listOf(clip))
            downloader.answers["7_v"] = XDownload.Got(ByteArray(5), "high.mp4", "video/mp4")
            val id = capture("これ $url")

            service.evaluate(id)

            val details = memo(id)
            assertEquals("video/mp4", details.attachments.single().mimeType)
            assertEquals("dest", details.deliveries.single().destinationId)
            assertEquals(1, scheduler.scheduled.size)
        }

    @Test
    fun linksAreAddedToTheEndOfTheBodyOnce() =
        runBlocking {
            post(links = listOf("https://example.com/article", "https://example.org/page"))
            val id = capture("$url\nhttps://example.org/page")

            service.evaluate(id)

            assertEquals(
                "$url\nhttps://example.org/page\n\nリンク先:\nhttps://example.com/article",
                memo(id).memo.body,
            )
            assertEquals(1_000L, memo(id).memo.updatedAt)
        }

    @Test
    fun aPostWithoutMediaOrLinksLeavesTheMemoAsItIs() =
        runBlocking {
            post()
            val id = capture(url)

            service.evaluate(id)

            assertEquals(url, memo(id).memo.body)
            assertEquals(0L, memo(id).memo.updatedAt)
            assertTrue(memo(id).attachments.isEmpty())
            assertTrue(memo(id).memo.evaluated)
        }

    @Test
    fun aMemoWithoutAPostUrlAsksNothing() =
        runBlocking {
            val id = capture("https://x.com/someone と https://example.com/a")

            assertTrue(service.evaluate(id))

            assertTrue(reader.asked.isEmpty())
            assertTrue(memo(id).memo.evaluated)
        }

    @Test
    fun atMostThreePostsAreReadForOneMemo() =
        runBlocking {
            val id = capture((1..5).joinToString("\n") { "https://x.com/a/status/$it" })

            service.evaluate(id)

            assertEquals(listOf("1", "2", "3"), reader.asked)
        }

    @Test
    fun aTemporaryFailureLeavesTheMemoUnevaluatedAndSchedulesAnotherTry() =
        runBlocking {
            ruleFor(ContentKind.URL)
            reader.answers["123"] = XReadResult.Unavailable(XFailure.TEMPORARY, "通信に失敗")
            val id = capture(url)

            assertFalse(service.evaluate(id))

            assertFalse(memo(id).memo.evaluated)
            assertTrue(memo(id).deliveries.isEmpty())
            assertEquals(listOf(id), retries.scheduled)
        }

    @Test
    fun theNextTryImportsAndThenEvaluates() =
        runBlocking {
            ruleFor(ContentKind.IMAGE)
            reader.answers["123"] = XReadResult.Unavailable(XFailure.TEMPORARY, "通信に失敗")
            val id = capture(url)
            service.evaluate(id)
            post(media = listOf(photoA))

            assertTrue(service.evaluate(id))

            assertEquals(1, memo(id).attachments.size)
            assertEquals(1, memo(id).deliveries.size)
            assertTrue(memo(id).memo.evaluated)
        }

    @Test
    fun onTheLastTryATemporaryFailureGivesUpAndTheRulesRun() =
        runBlocking {
            ruleFor(ContentKind.URL)
            reader.answers["123"] = XReadResult.Unavailable(XFailure.TEMPORARY, "通信に失敗")
            val id = capture(url)

            assertTrue(service.evaluate(id, lastAttempt = true))

            assertTrue(memo(id).memo.evaluated)
            assertEquals(1, memo(id).deliveries.size)
            assertTrue(retries.scheduled.isEmpty())
        }

    @Test
    fun aPermanentFailureEvaluatesTheMemoAsAUrlMemo() =
        runBlocking {
            ruleFor(ContentKind.URL)
            reader.answers["123"] = XReadResult.Unavailable(XFailure.PERMANENT, "Bearer Tokenが拒否された")
            val id = capture(url)

            assertTrue(service.evaluate(id))

            assertTrue(memo(id).memo.evaluated)
            assertEquals(1, memo(id).deliveries.size)
            assertTrue(retries.scheduled.isEmpty())
            assertEquals(url, memo(id).memo.body)
        }

    @Test
    fun whenXIsNotConfiguredTheMemoIsEvaluatedWithoutWaiting() =
        runBlocking {
            reader.answers["123"] = XReadResult.Unavailable(XFailure.NOT_CONFIGURED, "")
            val id = capture(url)

            assertTrue(service.evaluate(id))

            assertTrue(memo(id).memo.evaluated)
            assertTrue(retries.scheduled.isEmpty())
            assertTrue(downloader.asked.isEmpty())
        }

    @Test
    fun aTemporaryDownloadFailureKeepsWhatWasImportedAndTheRetryAddsOnlyTheRest() =
        runBlocking {
            post(media = listOf(photoA, photoB))
            downloader.answers["3_b"] = XDownload.Temporary("通信に失敗")
            val id = capture(url)

            assertFalse(service.evaluate(id))
            assertEquals(listOf("$id-x-3_a"), memo(id).attachments.map { it.id })
            downloader.answers.remove("3_b")
            downloader.asked.clear()

            assertTrue(service.evaluate(id))

            assertEquals(listOf("$id-x-3_a", "$id-x-3_b"), memo(id).attachments.map { it.id })
            assertEquals(listOf("3_b"), downloader.asked)
        }

    @Test
    fun aVideoThatIsTooLargeIsLeftOutAndNotedInTheBody() =
        runBlocking {
            post(media = listOf(photoA, clip))
            downloader.answers["7_v"] = XDownload.TooLarge
            val id = capture(url)

            assertTrue(service.evaluate(id))

            assertEquals(listOf("$id-x-3_a"), memo(id).attachments.map { it.id })
            assertEquals("$url\n\n（25MBを超える動画1件は取得していません）", memo(id).memo.body)
        }

    @Test
    fun mediaThatCannotBeFetchedIsSkipped() =
        runBlocking {
            post(media = listOf(photoA, photoB))
            downloader.answers["3_a"] = XDownload.Skipped
            val id = capture(url)

            assertTrue(service.evaluate(id))

            assertEquals(listOf("$id-x-3_b"), memo(id).attachments.map { it.id })
        }

    @Test
    fun anEvaluatedMemoIsNeverImportedAgain() =
        runBlocking {
            post(media = listOf(photoA))
            val id = capture(url)
            service.evaluate(id)
            reader.asked.clear()

            service.evaluate(id)

            assertTrue(reader.asked.isEmpty())
            assertEquals(1, memo(id).attachments.size)
        }

    @Test
    fun deletingAMemoCancelsItsNextTryAndRemovesImportedFiles() =
        runBlocking {
            post(media = listOf(photoA))
            val id = capture(url)
            service.evaluate(id)

            service.delete(id)

            assertEquals(listOf(id), retries.cancelled)
            assertTrue(disk.isEmpty())
        }
}
