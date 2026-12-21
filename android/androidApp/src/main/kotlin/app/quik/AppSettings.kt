package app.quik

import android.content.Context
import androidx.core.content.edit
import app.quik.shared.settings.RetentionDays

/** Small per-device settings (app-settings spec, "保持期間の設定"). */
class AppSettings(
    context: Context,
) {
    private val prefs = context.getSharedPreferences("settings", Context.MODE_PRIVATE)

    var retentionDays: Int
        get() = prefs.getInt(KEY_RETENTION, RetentionDays.DEFAULT)
        set(value) {
            require(RetentionDays.isValid(value))
            prefs.edit { putInt(KEY_RETENTION, value) }
        }

    /** Why the last LLM judgement was not obtained; null after one that was (app-settings spec, "LLMの判定の失敗の表示"). */
    var llmLastError: String?
        get() = prefs.getString(KEY_LLM_LAST_ERROR, null)
        set(value) {
            prefs.edit { if (value == null) remove(KEY_LLM_LAST_ERROR) else putString(KEY_LLM_LAST_ERROR, value) }
        }

    /** Why the last import of an X post failed; null after one that worked (app-settings spec, "取り込みの失敗の表示"). */
    var xLastError: String?
        get() = prefs.getString(KEY_X_LAST_ERROR, null)
        set(value) {
            prefs.edit { if (value == null) remove(KEY_X_LAST_ERROR) else putString(KEY_X_LAST_ERROR, value) }
        }

    private companion object {
        const val KEY_X_LAST_ERROR = "xLastError"
        const val KEY_RETENTION = "retentionDays"
        const val KEY_LLM_LAST_ERROR = "llmLastError"
    }
}
