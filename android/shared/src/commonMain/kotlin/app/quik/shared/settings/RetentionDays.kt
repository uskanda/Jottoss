package app.quik.shared.settings

/** The retention period: 1 to 365 days, 30 by default (app-settings spec, "保持期間の設定"). */
object RetentionDays {
    const val DEFAULT = 30
    val RANGE = 1..365

    fun isValid(days: Int): Boolean = days in RANGE

    fun parse(text: String): Int? = text.trim().toIntOrNull()?.takeIf(::isValid)
}
