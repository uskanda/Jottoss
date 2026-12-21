package app.quik.shared.task

import app.quik.shared.inbox.InboxService
import app.quik.shared.inbox.StoredFile
import app.quik.shared.model.EntryPoint
import app.quik.shared.sync.SyncOutcome

/** What became of a text saved with 「ToDoとして保存」. */
sealed interface SaveOutcome {
    data class AsTask(
        val task: Task,
    ) : SaveOutcome

    /** The task could not be made, so the text is an ordinary memo in the Inbox. */
    data class AsMemo(
        val memoId: String,
        val cause: TaskException,
    ) : SaveOutcome
}

/** What became of a memo after 「ToDoにする」. */
sealed interface ConvertOutcome {
    data class Done(
        val task: Task,
        /** False when the memo already had a task. */
        val created: Boolean,
        /** False when a send of the memo is not finished, so it stays in the Inbox. */
        val archived: Boolean,
    ) : ConvertOutcome

    data class Failed(
        val cause: TaskException,
    ) : ConvertOutcome

    /** The memo was deleted meanwhile. */
    data object Gone : ConvertOutcome
}

/** Makes tasks from what the user writes and from memos (docs/android.md, "ToDo にする"). */
class TaskMaker(
    private val inbox: InboxService,
    private val api: TaskApi,
    private val sync: suspend () -> SyncOutcome,
    private val newId: () -> String,
) {
    /**
     * Saves [text] as a task. Whatever goes wrong, the text is not lost: it becomes a memo, and the rules run on it
     * as on any other. With [files] the memo comes first, because a task holds no files: the task then points to it.
     */
    suspend fun save(
        text: String,
        entryPoint: EntryPoint,
        files: List<StoredFile> = emptyList(),
    ): SaveOutcome {
        val (title, memo) = requireNotNull(splitTaskText(text)) { "a task needs text" }
        if (files.isEmpty()) {
            return try {
                SaveOutcome.AsTask(api.add(newId(), title, memo))
            } catch (e: TaskException) {
                val id = inbox.capture(text.trim(), entryPoint, sourceApp = null, files = files)
                inbox.evaluate(id)
                SaveOutcome.AsMemo(id, e)
            }
        }
        val id = inbox.capture(text.trim(), entryPoint, sourceApp = null, files = files)
        return when (val outcome = fromMemo(id)) {
            is ConvertOutcome.Done -> SaveOutcome.AsTask(outcome.task)
            is ConvertOutcome.Failed -> {
                inbox.evaluate(id)
                SaveOutcome.AsMemo(id, outcome.cause)
            }
            ConvertOutcome.Gone -> error("the memo $id was just saved")
        }
    }

    /**
     * Turns a memo into a task on the server and takes it out of the Inbox. A memo the server has not seen in its
     * present form is synced first. [title] is needed only for a memo without text.
     */
    suspend fun fromMemo(
        memoId: String,
        title: String? = null,
    ): ConvertOutcome {
        val synced = inbox.isSynced(memoId) ?: return ConvertOutcome.Gone
        if (!synced) {
            when (val outcome = sync()) {
                SyncOutcome.Success -> Unit
                SyncOutcome.NotConfigured ->
                    return failed(TaskFailure.NOT_CONFIGURED, "サーバーを設定していません。メニューの「同期」で設定してください。")
                is SyncOutcome.Failed ->
                    return failed(if (outcome.offline) TaskFailure.OFFLINE else TaskFailure.SERVER, outcome.reason)
            }
        }
        val made =
            try {
                api.fromMemo(memoId, title)
            } catch (e: TaskException) {
                return ConvertOutcome.Failed(e)
            }
        return ConvertOutcome.Done(made.task, made.created, inbox.closeAsTask(memoId))
    }

    private fun failed(
        failure: TaskFailure,
        message: String,
    ) = ConvertOutcome.Failed(TaskException(failure, message))
}
