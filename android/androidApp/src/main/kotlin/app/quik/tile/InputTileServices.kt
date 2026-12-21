package app.quik.tile

import android.annotation.SuppressLint
import android.app.PendingIntent
import android.content.Intent
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import app.quik.capture.QuickInputActivity
import app.quik.capture.QuickTaskActivity
import app.quik.shared.model.EntryPoint

/** A Quick Settings tile that opens one of the small input screens with one press (docs/android.md, "記録の入口"). */
abstract class InputTileService : TileService() {
    protected abstract fun screen(): Intent

    // Without a state the panel greys the tile out as unavailable.
    override fun onStartListening() {
        super.onStartListening()
        qsTile?.apply {
            state = Tile.STATE_INACTIVE
            updateTile()
        }
    }

    @SuppressLint("StartActivityAndCollapseDeprecated")
    override fun onClick() {
        super.onClick()
        if (Build.VERSION.SDK_INT >= 34) {
            val pending = PendingIntent.getActivity(this, 0, screen(), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            startActivityAndCollapse(pending)
        } else {
            @Suppress("DEPRECATION")
            startActivityAndCollapse(screen())
        }
    }
}

/** 「Jottossに書く」: a memo. */
class QuickInputTileService : InputTileService() {
    override fun screen() = QuickInputActivity.intent(this, EntryPoint.TILE)
}

/** 「ToDoを入れる」: a task. */
class QuickTaskTileService : InputTileService() {
    override fun screen() = QuickTaskActivity.intent(this, EntryPoint.TILE)
}
