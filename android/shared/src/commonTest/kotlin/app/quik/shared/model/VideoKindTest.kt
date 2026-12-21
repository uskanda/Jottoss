package app.quik.shared.model

import kotlin.test.Test
import kotlin.test.assertEquals

class VideoKindTest {
    private fun attachment(mimeType: String) = Attachment("a", "m", "/files/a", mimeType, "a", 3)

    @Test
    fun aVideoAttachmentMakesTheMemoAVideoMemo() {
        assertEquals(setOf(ContentKind.VIDEO), contentKinds("", listOf(attachment("video/mp4"))))
        assertEquals(
            setOf(ContentKind.URL, ContentKind.IMAGE, ContentKind.VIDEO),
            contentKinds("https://x.com/a/status/1", listOf(attachment("image/jpeg"), attachment("video/mp4"))),
        )
    }

    @Test
    fun theVideoKindReadsBackFromARule() {
        val conditions = listOf<Condition>(Condition.KindIs(ContentKind.VIDEO))

        assertEquals(DecodedConditions(conditions, null), ConditionCodec.decode(ConditionCodec.encode(conditions)))
    }
}
