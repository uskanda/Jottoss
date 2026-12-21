package app.quik.shared.inbox

import androidx.sqlite.driver.AndroidSQLiteDriver
import androidx.test.core.app.ApplicationProvider
import app.quik.shared.db.DatabaseFactory
import app.quik.shared.db.QuikDatabase
import app.quik.shared.db.toEntity
import app.quik.shared.model.Condition
import app.quik.shared.model.ContentKind
import app.quik.shared.model.EntryPoint
import app.quik.shared.model.Rule
import app.quik.shared.model.SendMode
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class EvaluateTest {
    private lateinit var db: QuikDatabase
    private val scheduler = RecordingScheduler()
    private val notifier = RecordingNotifier()
    private var nextId = 0
    private lateinit var service: InboxService

    @Before
    fun setUp() {
        db = DatabaseFactory.inMemory(ApplicationProvider.getApplicationContext(), AndroidSQLiteDriver())
        service = InboxService(db, clock = { 1_000L }, ids = { "id${nextId++}" }, scheduler = scheduler, notifier = notifier)
    }

    @After
    fun tearDown() {
        db.close()
    }

    private suspend fun addRule(
        id: String,
        priority: Int,
        condition: Condition,
        sendMode: SendMode = SendMode.AUTO,
        continueEvaluation: Boolean = false,
    ) = db.ruleDao().upsert(
        Rule(id, id, true, priority, listOf(condition), "dest-$id", sendMode, continueEvaluation).toEntity(),
    )

    private val image = StoredFile("/files/a.png", "image/png", "a.png", 1)

    @Test
    fun autoRuleMakesAPendingDeliveryAndSchedulesIt() =
        runBlocking {
            addRule("images", 1, Condition.KindIs(ContentKind.IMAGE))
            val memoId = service.capture("", EntryPoint.SHARE, null, listOf(image))

            service.evaluate(memoId)

            val deliveries = db.deliveryDao().forMemo(memoId)
            assertEquals(listOf("PENDING"), deliveries.map { it.status })
            assertEquals(listOf("dest-images"), deliveries.map { it.destinationId })
            assertEquals(deliveries.map { it.id }, scheduler.scheduled)
            assertTrue(
                db
                    .memoDao()
                    .getMemo(memoId)!!
                    .memo.evaluated,
            )
        }

    @Test
    fun confirmRuleWaitsForTheUserAndNotifies() =
        runBlocking {
            addRule("check", 1, Condition.KindIs(ContentKind.IMAGE), sendMode = SendMode.CONFIRM)
            val memoId = service.capture("", EntryPoint.WIDGET, null, listOf(image))

            service.evaluate(memoId)

            assertEquals(listOf("AWAITING_CONFIRMATION"), db.deliveryDao().forMemo(memoId).map { it.status })
            assertTrue(scheduler.scheduled.isEmpty())
            assertEquals(listOf(memoId), notifier.awaiting)
        }

    @Test
    fun unmatchedMemoStaysUnprocessed() =
        runBlocking {
            addRule("pdf", 1, Condition.KindIs(ContentKind.PDF))
            val memoId = service.capture("買い物", EntryPoint.TILE, null, emptyList())

            service.evaluate(memoId)

            assertTrue(db.deliveryDao().forMemo(memoId).isEmpty())
            assertTrue(
                db
                    .memoDao()
                    .getMemo(memoId)!!
                    .memo.evaluated,
            )
        }

    @Test
    fun evaluatingTwiceDoesNotDuplicateDeliveries() =
        runBlocking {
            addRule("images", 1, Condition.KindIs(ContentKind.IMAGE))
            val memoId = service.capture("", EntryPoint.SHARE, null, listOf(image))

            service.evaluate(memoId)
            service.evaluate(memoId)

            assertEquals(1, db.deliveryDao().forMemo(memoId).size)
        }

    @Test
    fun evaluatePendingPicksUpMemosLeftUnevaluated() =
        runBlocking {
            addRule("text", 1, Condition.KeywordContains("献立"))
            val left = service.capture("今日の献立", EntryPoint.SHARE, null, emptyList())

            service.evaluatePending(createdBefore = 2_000L)

            assertEquals(1, db.deliveryDao().forMemo(left).size)
        }

    @Test
    fun evaluatePendingLeavesMemosCapturedAfterTheProcessStarted() =
        runBlocking {
            addRule("text", 1, Condition.KeywordContains("献立"))
            val open = service.capture("今日の献立", EntryPoint.SHARE, null, emptyList())

            service.evaluatePending(createdBefore = 1_000L)

            assertTrue(db.deliveryDao().forMemo(open).isEmpty())
        }

    @Test
    fun appendedTextIsEvaluatedWithTheBody() =
        runBlocking {
            addRule("text", 1, Condition.KeywordContains("献立"))
            val memoId = service.capture("", EntryPoint.SHARE, null, listOf(image))

            service.appendBody(memoId, "献立")
            service.evaluate(memoId)

            assertEquals(
                "献立",
                db
                    .memoDao()
                    .getMemo(memoId)!!
                    .memo.body,
            )
            assertEquals(1, db.deliveryDao().forMemo(memoId).size)
        }

    @Test
    fun rulesCreatedLaterDoNotTouchSavedMemos() =
        runBlocking {
            val memoId = service.capture("今日の献立", EntryPoint.APP, null, emptyList())
            service.evaluate(memoId)
            addRule("text", 1, Condition.KeywordContains("献立"))

            service.evaluatePending(createdBefore = 2_000L)

            assertTrue(db.deliveryDao().forMemo(memoId).isEmpty())
        }
}
