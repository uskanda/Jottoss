package app.quik.shared.task

import app.quik.shared.sync.MemoDto
import app.quik.shared.sync.SyncSettings
import kotlinx.coroutines.test.runTest
import kotlin.random.Random
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class TaskStoresTest {
    private val api = FakeTaskApi()
    private val file = MemoryFile()
    private var settings: SyncSettings? = SyncSettings("https://jottoss.example.com", "id", "secret")
    private var now = 1_000L
    private var nextId = 0

    /** A store as a new process has it: only the file is kept. */
    private fun today() = TodayStore(api, TaskCache(file) { settings }, { now }, { "new${nextId++}" })

    private fun search() = SearchStore(api, TaskCache(file) { settings }, { now })

    private fun TodayStore.titles() =
        state.value.tasks
            ?.map { it.title }

    @Test
    fun theLastListIsShownWhileTheServerIsOutOfReach() =
        runTest {
            api.put("a")
            api.put("寝かせ中", status = TaskStatus.DORMANT)
            today().refresh()

            api.failure = TaskFailure.OFFLINE
            now = 9_000
            val store = today()
            store.refresh()

            val state = store.state.value
            assertEquals(listOf("a"), store.titles())
            assertEquals(1, state.dormantCount)
            assertEquals(1_000, state.readAt)
            assertTrue(state.offline)
            assertFalse(state.loading)

            api.failure = null
            store.refresh()
            assertNull(store.state.value.failure)
            assertEquals(9_000, store.state.value.readAt)
        }

    @Test
    fun theListOfAnotherServerIsNotShown() =
        runTest {
            api.put("a")
            today().refresh()

            settings = settings!!.copy(serverUrl = "https://other.example.com")
            api.failure = TaskFailure.OFFLINE
            val store = today()
            store.refresh()
            assertNull(store.titles())
        }

    @Test
    fun forgettingRemovesTheListFromTheScreenAndTheDevice() =
        runTest {
            api.put("a")
            val store = today()
            store.refresh()
            store.forget()
            assertNull(store.titles())
            assertNull(file.data)
        }

    @Test
    fun withoutSettingsThereIsNoList() =
        runTest {
            api.put("a")
            val store = today()
            store.refresh()
            settings = null
            api.failure = TaskFailure.NOT_CONFIGURED
            store.refresh()
            assertNull(store.titles())
            assertEquals(
                TaskFailure.NOT_CONFIGURED,
                store.state.value.failure
                    ?.failure,
            )
        }

    @Test
    fun whatTheUserDoesShowsAtOnceAndIsKeptOnTheDevice() =
        runTest {
            api.put("a")
            val store = today()
            store.refresh()

            assertTrue(store.add("b"))
            assertEquals(listOf("b", "a"), store.titles())
            assertTrue(store.complete("a"))
            assertEquals(listOf("b"), store.titles())
            assertEquals(TaskStatus.DONE, api.tasks.getValue("a").status)
            assertTrue(store.edit("new0", TaskEdit("c", null, "2027-01-01", null)))
            assertEquals(listOf("c"), store.titles())
            // The undo puts it back where it was, below the newer one.
            assertTrue(store.restore("a"))
            assertEquals(listOf("c", "a"), store.titles())
            assertTrue(
                store.state.value.busy
                    .isEmpty(),
            )

            api.failure = TaskFailure.OFFLINE
            val later = today()
            later.refresh()
            assertEquals(listOf("c", "a"), later.titles())
        }

    @Test
    fun aFailedChangeLeavesTheListAndSaysWhy() =
        runTest {
            api.put("a")
            val store = today()
            store.refresh()
            api.failure = TaskFailure.SERVER

            assertFalse(store.complete("a"))
            assertFalse(store.add("b"))

            assertEquals(listOf("a"), store.titles())
            assertNotNull(store.state.value.failure)
            store.dismissFailure()
            assertNull(store.state.value.failure)
        }

    @Test
    fun sendingAgainAfterALostAnswerMakesOneTask() =
        runTest {
            val store = today()
            store.refresh()
            api.loseAnswers = true
            assertFalse(store.add("牛乳"))
            api.loseAnswers = false
            assertTrue(store.add("牛乳"))
            assertEquals(1, api.tasks.size)

            assertTrue(store.add("牛乳"))
            assertEquals(2, api.tasks.size)
        }

    @Test
    fun aTaskTurnedBackIntoAMemoLeavesTheList() =
        runTest {
            api.put("a", title = "牛乳を買う")
            api.put("b")
            val store = today()
            store.refresh()

            val moved = store.toMemo("a")
            assertEquals(TaskMemo("memo-of-a", created = true), moved)
            assertEquals("牛乳を買う", api.memos["memo-of-a"])
            assertEquals(listOf("b"), store.titles())

            api.failure = TaskFailure.OFFLINE
            assertNull(store.toMemo("b"))
            assertEquals(listOf("b"), store.titles())
            assertNotNull(store.state.value.failure)
        }

    @Test
    fun aListReadBeforeAChangeDoesNotUndoIt() =
        runTest {
            api.put("a")
            api.put("b")
            val store = today()
            store.refresh()
            var once = true
            api.whileReading = {
                if (once) {
                    once = false
                    store.complete("a")
                }
            }
            store.refresh()
            assertEquals(listOf("b"), store.titles())
        }

    @Test
    fun theReviewBandNeedsAnAnswerButTheListDoesNotNeedTheBand() =
        runTest {
            api.put("a")
            api.pending = true
            val store = today()
            store.refresh()
            assertTrue(store.state.value.reviewPending)

            api.pendingFails = true
            store.refresh()
            assertFalse(store.state.value.reviewPending)
            assertNull(store.state.value.failure)
            assertEquals(listOf("a"), store.titles())
        }

    @Test
    fun searchKeepsTheLastResultForWhenTheServerIsOutOfReach() =
        runTest {
            val memo = MemoDto("m1", "牛乳", 1, 1, "APP", evaluated = true)
            api.found = SearchAnswer(listOf(api.put("a")), listOf(memo, memo.copy(id = "m2", deletedAt = 2)))
            val store = search()
            store.search(" 牛乳 ")
            assertEquals("牛乳", store.state.value.query)
            assertEquals(
                2,
                store.state.value.hits!!
                    .size,
            )

            api.failure = TaskFailure.OFFLINE
            val later = search()
            later.search("卵")
            assertEquals("牛乳", later.state.value.query)
            assertEquals(
                2,
                later.state.value.hits!!
                    .size,
            )
            assertEquals(1_000, later.state.value.readAt)
            assertEquals(
                TaskFailure.OFFLINE,
                later.state.value.failure
                    ?.failure,
            )

            // Any other failure says nothing about the old result, so it is not brought up.
            api.failure = TaskFailure.SERVER
            later.search("卵")
            assertEquals("卵", later.state.value.query)
            assertNull(later.state.value.hits)

            later.search("  ")
            assertEquals(SearchState(), later.state.value)
        }

    @Test
    fun theFirstLineIsTheTitleAndTheWholeTextTheMemo() {
        assertEquals("牛乳" to null, splitTaskText("  牛乳 \n"))
        assertEquals("牛乳" to "牛乳\n2本", splitTaskText("\n牛乳\n2本"))
        val long = "あ".repeat(101)
        assertEquals("あ".repeat(100) + "…" to long, splitTaskText(long))
        assertNull(splitTaskText(" \n "))
    }

    @Test
    fun aTaskIdIsAUlidOfItsTime() {
        val id = newTaskId(1_469_918_176_385, Random(1))
        assertTrue(Regex("[0-9A-HJKMNP-TV-Z]{26}").matches(id), id)
        assertEquals("01ARYZ6S41", id.take(10))
        assertTrue(newTaskId(1) != newTaskId(1))
    }
}
