package app.quik.shared.db

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import androidx.room.Transaction
import androidx.room.Upsert
import kotlinx.coroutines.flow.Flow

@Dao
interface MemoDao {
    @Upsert
    suspend fun upsertMemo(memo: MemoEntity)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insertAttachments(attachments: List<AttachmentEntity>)

    @Transaction
    suspend fun insertMemoWithAttachments(
        memo: MemoEntity,
        attachments: List<AttachmentEntity>,
    ) {
        upsertMemo(memo)
        if (attachments.isNotEmpty()) insertAttachments(attachments)
    }

    @Transaction
    @Query("SELECT * FROM memo WHERE archivedAt IS NULL ORDER BY createdAt DESC")
    fun observeInbox(): Flow<List<MemoWithDetails>>

    @Transaction
    @Query("SELECT * FROM memo WHERE archivedAt IS NOT NULL ORDER BY archivedAt DESC")
    fun observeArchive(): Flow<List<MemoWithDetails>>

    @Transaction
    @Query("SELECT * FROM memo WHERE id = :id")
    suspend fun getMemo(id: String): MemoWithDetails?

    @Transaction
    @Query("SELECT * FROM memo WHERE id = :id")
    fun observeMemo(id: String): Flow<MemoWithDetails?>

    @Transaction
    @Query("SELECT * FROM memo WHERE instr(lower(body), lower(:query)) > 0 ORDER BY createdAt DESC LIMIT :limit")
    suspend fun search(
        query: String,
        limit: Int,
    ): List<MemoWithDetails>

    @Query("UPDATE memo SET body = :body WHERE id = :id")
    suspend fun updateBody(
        id: String,
        body: String,
    )

    @Query("UPDATE memo SET archivedAt = :archivedAt WHERE id = :id")
    suspend fun setArchivedAt(
        id: String,
        archivedAt: Long?,
    )

    @Query("SELECT * FROM attachment WHERE memoId = :memoId")
    suspend fun attachments(memoId: String): List<AttachmentEntity>

    /** The server has the file now; the device copy moved to the cache, which the system may clear. */
    @Query("UPDATE attachment SET remote = 1, path = NULL WHERE id = :id")
    suspend fun markAttachmentUploaded(id: String)

    @Query("DELETE FROM attachment WHERE id = :id")
    suspend fun deleteAttachment(id: String)

    @Query("DELETE FROM memo WHERE id = :id")
    suspend fun deleteMemo(id: String)

    @Query("DELETE FROM memo")
    suspend fun deleteAll()

    @Query("SELECT path FROM attachment WHERE path IS NOT NULL")
    suspend fun localPaths(): List<String>
}

@Dao
interface TaskDao {
    @Query("SELECT * FROM task WHERE status = 'active' ORDER BY createdAt DESC, id DESC")
    fun observeActive(): Flow<List<TaskEntity>>

    @Query("SELECT * FROM task WHERE id = :id")
    suspend fun get(id: String): TaskEntity?

    @Query("SELECT * FROM task WHERE instr(lower(title), lower(:query)) > 0 ORDER BY createdAt DESC LIMIT :limit")
    suspend fun search(
        query: String,
        limit: Int,
    ): List<TaskEntity>

    @Upsert
    suspend fun upsert(task: TaskEntity)

    @Query("DELETE FROM task WHERE id = :id")
    suspend fun delete(id: String)

    @Query("DELETE FROM task")
    suspend fun deleteAll()

    @Transaction
    suspend fun replaceAll(tasks: List<TaskEntity>) {
        deleteAll()
        tasks.forEach { upsert(it) }
    }
}

@Dao
interface OutboxDao {
    @Insert
    suspend fun insert(entry: OutboxEntity): Long

    @Query("SELECT * FROM outbox ORDER BY seq")
    suspend fun all(): List<OutboxEntity>

    @Query("SELECT * FROM outbox ORDER BY seq")
    fun observeAll(): Flow<List<OutboxEntity>>

    @Query("SELECT * FROM outbox WHERE seq = :seq")
    suspend fun get(seq: Long): OutboxEntity?

    @Query("SELECT COUNT(*) FROM outbox WHERE targetId = :targetId")
    suspend fun countFor(targetId: String): Int

    @Query("SELECT DISTINCT targetId FROM outbox")
    suspend fun targets(): List<String>

    /** Points the changes waiting for one item at another, when the server answered with its own id. */
    @Query("UPDATE outbox SET targetId = :to WHERE targetId = :from")
    suspend fun retarget(
        from: String,
        to: String,
    )

    @Query("SELECT DISTINCT targetId FROM outbox")
    fun observeTargets(): Flow<List<String>>

    @Query("UPDATE outbox SET attempts = attempts + 1, lastError = :error WHERE seq = :seq")
    suspend fun recordAttempt(
        seq: Long,
        error: String,
    )

    @Query("UPDATE outbox SET failed = 1, lastError = :error WHERE seq = :seq")
    suspend fun markFailed(
        seq: Long,
        error: String,
    )

    @Query("UPDATE outbox SET failed = 0 WHERE seq = :seq")
    suspend fun clearFailed(seq: Long)

    @Query("DELETE FROM outbox WHERE seq = :seq")
    suspend fun delete(seq: Long)

    @Query("DELETE FROM outbox")
    suspend fun deleteAll()
}

@Dao
interface MetaDao {
    @Upsert
    suspend fun put(meta: SyncMetaEntity)

    @Query("SELECT value FROM sync_meta WHERE name = :name")
    suspend fun get(name: String): String?

    @Query("SELECT * FROM sync_meta")
    fun observeAll(): Flow<List<SyncMetaEntity>>

    @Query("DELETE FROM sync_meta")
    suspend fun clear()
}
