package app.quik.shared.model

/** The name of a capture entry point as connectors write it into what they send, the same names the rule screen shows. */
fun EntryPoint.label(): String =
    when (this) {
        EntryPoint.SHARE -> "共有画面"
        EntryPoint.WIDGET -> "ウィジェット"
        EntryPoint.TILE -> "タイル"
        EntryPoint.APP -> "アプリ本体"
        EntryPoint.WEB -> "Web"
    }
