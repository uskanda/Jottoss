package app.quik.shared.model

/** Where a memo was captured. The server keeps the same names (`ENTRY_POINTS` in `src/memo-contract.ts`). */
enum class EntryPoint {
    SHARE,
    WIDGET,
    TILE,
    APP,

    /** Recorded in the web app or by Claude. */
    WEB,
}
