package app.quik.shared.data

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class RefusalTest {
    @Test
    fun aForwardedMemoSaysWhyAndWhatToDo() {
        val refusal = explainRefusal("サーバーが受け付けませんでした（送信を始めたメモは変えられない、HTTP 409）。")
        assertEquals("サーバーがこのメモをほかへ転送したので、直せません。", refusal.reason)
        assertTrue("新しいメモ" in refusal.next)
    }

    @Test
    fun aTaskChangedElsewhereSaysSo() {
        val refusal = explainRefusal("サーバーが受け付けませんでした（done から active へは変えられない、HTTP 409）。")
        assertTrue("先に変わっています" in refusal.reason)
    }

    @Test
    fun anUnknownRefusalKeepsTheServersWords() {
        val refusal = explainRefusal("サーバーが受け付けませんでした（HTTP 422）。")
        assertEquals("サーバーが受け付けませんでした（HTTP 422）。", refusal.reason)
        assertTrue("取り消してください" in refusal.next)
        assertEquals("サーバーが受け付けませんでした。", explainRefusal(null).reason)
    }
}
