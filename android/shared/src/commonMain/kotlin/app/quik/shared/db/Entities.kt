package app.quik.shared.db

import androidx.room.ColumnInfo
import androidx.room.Embedded
import androidx.room.Entity
import androidx.room.ForeignKey
import androidx.room.Index
import androidx.room.PrimaryKey
import androidx.room.Relation

/**
 * A memo as the server last told it, with the changes made here that are not sent yet (docs/android.md, "データの置き場所").
 * The server holds the memo; this row is the copy the app reads and edits while it cannot reach the server.
 */
@Entity(tableName = "memo", indices = [Index("archivedAt")])
data class MemoEntity(
    @PrimaryKey val id: String,
    val body: String,
    val createdAt: Long,
    val entryPoint: String,
    val sourceApp: String?,
    val archivedAt: Long?,
    /** When the body last changed, as the server counts it. */
    val updatedAt: Long,
    /** The memo's tag names, one per line, as the server last told them. */
    @ColumnInfo(defaultValue = "") val tags: String = "",
)

@Entity(
    tableName = "attachment",
    foreignKeys = [
        ForeignKey(
            entity = MemoEntity::class,
            parentColumns = ["id"],
            childColumns = ["memoId"],
            onDelete = ForeignKey.CASCADE,
        ),
    ],
    indices = [Index("memoId")],
)
data class AttachmentEntity(
    @PrimaryKey val id: String,
    val memoId: String,
    /** The file in the app's own storage; null when only the server has it. */
    val path: String?,
    val mimeType: String,
    val fileName: String,
    val sizeBytes: Long,
    /** True when the file is stored on the server. */
    @ColumnInfo(defaultValue = "0") val remote: Boolean = false,
)

/** An active task as the server last told it, with the changes made here that are not sent yet. */
@Entity(tableName = "task")
data class TaskEntity(
    @PrimaryKey val id: String,
    val title: String,
    val memo: String?,
    /** The server's name for the status, such as `active` or `done`. */
    val status: String,
    val hardDue: String?,
    val softTarget: String?,
    /** Tag names, one per line. */
    val tags: String,
    /** ISO 8601, as the server writes it. */
    val createdAt: String,
    val sourceMemoId: String?,
    /** How it repeats, as the server's JSON; null when it does not. */
    val recurrence: String? = null,
    /** [recurrence] in words. */
    val recurrenceLabel: String? = null,
    /** The day it comes into 今やる, `YYYY-MM-DD`; null when it is always there. */
    val showFrom: String? = null,
)

/**
 * A change made here that the server has not taken yet (docs/android.md, "通信できないとき"). They are sent in [seq]
 * order. A change the server refused stays with [failed] set until the user sends it again or gives it up.
 */
@Entity(tableName = "outbox", indices = [Index("targetId")])
data class OutboxEntity(
    @PrimaryKey(autoGenerate = true) val seq: Long = 0,
    /** One of [OutboxKind]. */
    val kind: String,
    /** The memo or task the change is about. */
    val targetId: String,
    /** What the change needs besides the current row, as JSON; empty when nothing. */
    val payload: String,
    val createdAt: Long,
    @ColumnInfo(defaultValue = "0") val attempts: Int = 0,
    val lastError: String? = null,
    @ColumnInfo(defaultValue = "0") val failed: Boolean = false,
)

/** Small values kept between runs, see [MetaKey]. */
@Entity(tableName = "sync_meta")
data class SyncMetaEntity(
    @PrimaryKey val name: String,
    val value: String,
)

/** A memo with its attachments. */
data class MemoWithDetails(
    @Embedded val memo: MemoEntity,
    @Relation(parentColumn = "id", entityColumn = "memoId")
    val attachments: List<AttachmentEntity>,
)

/** Names in the outbox's `kind` column. */
object OutboxKind {
    const val CREATE_MEMO = "CREATE_MEMO"
    const val EDIT_MEMO = "EDIT_MEMO"
    const val ARCHIVE_MEMO = "ARCHIVE_MEMO"
    const val DELETE_MEMO = "DELETE_MEMO"
    const val REMOVE_ATTACHMENT = "REMOVE_ATTACHMENT"
    const val MEMO_TO_TASK = "MEMO_TO_TASK"
    const val CREATE_TASK = "CREATE_TASK"
    const val PATCH_TASK = "PATCH_TASK"

    /** A memo of the version 2 app, sent once with the old sync so that nothing written before the update is lost. */
    const val LEGACY_PUSH = "LEGACY_PUSH"

    /**
     * A deletion made in the version 2 app, sent once with the old sync. The old sync takes a deletion of a memo that
     * the device had sent on, which the memo API refuses. [OutboxEntity.createdAt] holds when the memo was deleted.
     */
    const val LEGACY_DELETE = "LEGACY_DELETE"
}

/** Names in the sync_meta table. */
object MetaKey {
    /** The server's change number the memo copy is up to. */
    const val CURSOR = "cursor"

    /** When the copy last matched the server. */
    const val LAST_PULL = "lastPullAt"

    /** Why the last exchange with the server failed; empty after one that worked. */
    const val LAST_ERROR = "lastError"

    /** True when the last exchange failed because the server could not be reached. */
    const val OFFLINE = "offline"
    const val DORMANT_COUNT = "dormantCount"
    const val REVIEW_PENDING = "reviewPending"
}

/** The tag names of a `tags` column. */
fun String.tagList(): List<String> = split('\n').filter { it.isNotEmpty() }
