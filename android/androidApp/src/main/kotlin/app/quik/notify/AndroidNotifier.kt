package app.quik.notify

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import app.quik.MainActivity
import app.quik.R
import app.quik.container
import app.quik.shared.db.QuikDatabase
import app.quik.shared.db.toModel
import app.quik.shared.inbox.InboxNotifier
import app.quik.shared.model.Delivery
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/** Notifications for memos that need the user (delivery spec, "確認待ちの通知" and "失敗の通知"). */
class AndroidNotifier(
    private val context: Context,
    private val db: () -> QuikDatabase,
    private val scope: CoroutineScope,
) : InboxNotifier {
    init {
        val manager = context.getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL_AWAITING, "確認待ち", NotificationManager.IMPORTANCE_DEFAULT),
        )
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL_FAILURE, "送信の失敗", NotificationManager.IMPORTANCE_DEFAULT),
        )
    }

    private fun allowed() =
        android.os.Build.VERSION.SDK_INT < 33 ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

    override fun awaitingConfirmation(
        memoId: String,
        deliveries: List<Delivery>,
    ) {
        if (!allowed()) return
        scope.launch {
            val memo = db().memoDao().getMemo(memoId) ?: return@launch
            val names = deliveries.mapNotNull { db().destinationDao().get(it.destinationId)?.name }.joinToString("、")
            // A rule with a fuzzy condition only ever matches by the LLM's judgement (inbox spec).
            val byLlm =
                deliveries.any { d ->
                    d.ruleId?.let {
                        db()
                            .ruleDao()
                            .get(it)
                            ?.toModel()
                            ?.usesLlm
                    } == true
                }
            val notification =
                NotificationCompat
                    .Builder(context, CHANNEL_AWAITING)
                    .setSmallIcon(R.drawable.ic_jottoss)
                    .setContentTitle(if (byLlm) "確認待ち（LLMの判定）: $names" else "確認待ち: $names")
                    .setContentText(summary(memo.memo.body, memo.attachments.size))
                    .setContentIntent(openMemo(memoId))
                    .setAutoCancel(true)
                    .addAction(0, "送信", action(ACTION_CONFIRM, memoId))
                    .addAction(0, "転送先を変える", openMemo(memoId, chooseDestination = true))
                    .addAction(0, "Inboxに残す", action(ACTION_KEEP, memoId))
                    .build()
            post(awaitingId(memoId), notification)
        }
    }

    override fun deliveryFailed(delivery: Delivery) {
        if (!allowed()) return
        scope.launch {
            val name = db().destinationDao().get(delivery.destinationId)?.name ?: "転送先"
            val memo = db().memoDao().getMemo(delivery.memoId) ?: return@launch
            val notification =
                NotificationCompat
                    .Builder(context, CHANNEL_FAILURE)
                    .setSmallIcon(R.drawable.ic_jottoss)
                    .setContentTitle("${name}への送信に失敗しました")
                    .setContentText(listOfNotNull(delivery.lastError, summary(memo.memo.body, memo.attachments.size)).joinToString(" / "))
                    .setContentIntent(openMemo(delivery.memoId))
                    .setAutoCancel(true)
                    .build()
            post(delivery.id.hashCode(), notification)
        }
    }

    override fun clear(memoId: String) {
        NotificationManagerCompat.from(context).cancel(awaitingId(memoId))
    }

    @Suppress("MissingPermission")
    private fun post(
        id: Int,
        notification: android.app.Notification,
    ) {
        if (allowed()) NotificationManagerCompat.from(context).notify(id, notification)
    }

    private fun summary(
        body: String,
        attachments: Int,
    ): String =
        listOfNotNull(
            body
                .lines()
                .firstOrNull()
                ?.take(60)
                ?.ifBlank { null },
            if (attachments > 0) "添付 ${attachments}件" else null,
        ).joinToString(" / ")
            .ifEmpty { "メモ" }

    private fun openMemo(
        memoId: String,
        chooseDestination: Boolean = false,
    ): PendingIntent {
        val intent =
            Intent(context, MainActivity::class.java)
                .putExtra(MainActivity.EXTRA_MEMO, memoId)
                .putExtra(MainActivity.EXTRA_CHOOSE_DESTINATION, chooseDestination)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        val request = (memoId + chooseDestination).hashCode()
        return PendingIntent.getActivity(context, request, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    private fun action(
        action: String,
        memoId: String,
    ): PendingIntent {
        val intent =
            Intent(context, NotificationActionReceiver::class.java)
                .setAction(action)
                .putExtra(EXTRA_MEMO, memoId)
        return PendingIntent.getBroadcast(
            context,
            (action + memoId).hashCode(),
            intent,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
    }

    companion object {
        const val CHANNEL_AWAITING = "awaiting"
        const val CHANNEL_FAILURE = "failure"
        const val ACTION_CONFIRM = "app.quik.action.CONFIRM"
        const val ACTION_KEEP = "app.quik.action.KEEP"
        const val EXTRA_MEMO = "memo"

        fun awaitingId(memoId: String) = ("awaiting" + memoId).hashCode()
    }
}

/** Handles "送信" and "Inboxに残す" without opening the app. */
class NotificationActionReceiver : BroadcastReceiver() {
    override fun onReceive(
        context: Context,
        intent: Intent,
    ) {
        val memoId = intent.getStringExtra(AndroidNotifier.EXTRA_MEMO) ?: return
        val pending = goAsync()
        val container = context.container
        container.scope.launch {
            try {
                when (intent.action) {
                    AndroidNotifier.ACTION_CONFIRM -> container.inbox.confirm(memoId)
                    AndroidNotifier.ACTION_KEEP -> container.inbox.keepInInbox(memoId)
                }
            } finally {
                pending.finish()
            }
        }
    }
}
