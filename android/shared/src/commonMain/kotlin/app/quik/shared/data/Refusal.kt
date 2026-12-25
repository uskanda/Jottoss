package app.quik.shared.data

/** Why the server refused a change, and what the user can do about it, in words for the screen. */
data class Refusal(
    val reason: String,
    val next: String,
)

private const val DISCARD_RESTORES = "取り消すと、端末の内容がサーバーの内容に戻ります。"

/**
 * Explains a refused change from the message kept with it. The server's words are matched for the refusals that
 * happen in use (src/memos.ts, src/app.ts); any other keeps the message as it came.
 */
fun explainRefusal(lastError: String?): Refusal {
    val message = lastError.orEmpty()
    return when {
        "送信を始めたメモは変えられない" in message ->
            Refusal(
                "サーバーがこのメモをほかへ転送したので、直せません。",
                DISCARD_RESTORES + "直したい内容は、新しいメモにしてください。",
            )
        "メモは削除されている" in message ->
            Refusal("このメモは、ほかの端末かブラウザで削除されています。", "取り消してください。")
        "へは変えられない" in message || "のタスクは仕分けられない" in message ->
            Refusal("このToDoの状態が、ほかの端末かブラウザで先に変わっています。", DISCARD_RESTORES)
        "添付は25MBまで" in message ->
            Refusal("添付が25MBより大きいので、受け付けられません。", "取り消して、小さいファイルで記録し直してください。")
        "画像、PDF、MP4の動画以外" in message ->
            Refusal("送れる添付は、画像、PDF、MP4の動画だけです。", "取り消して、別の形のファイルで記録し直してください。")
        "本文か添付が要る" in message ->
            Refusal("本文も添付も無いメモは、送れません。", DISCARD_RESTORES)
        else ->
            Refusal(
                message.ifEmpty { "サーバーが受け付けませんでした。" },
                "もう一度送っても同じなら、取り消してください。$DISCARD_RESTORES",
            )
    }
}
