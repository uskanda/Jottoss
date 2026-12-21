package app.quik.shared.db

import androidx.room.Dao
import androidx.room.Delete
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import androidx.room.Transaction
import androidx.room.Upsert
import kotlinx.coroutines.flow.Flow

@Dao
interface MemoDao {
    @Insert
    suspend fun insertMemo(memo: MemoEntity)

    @Insert
    suspend fun insertAttachments(attachments: List<AttachmentEntity>)

    @Transaction
    suspend fun insertMemoWithAttachments(
        memo: MemoEntity,
        attachments: List<AttachmentEntity>,
    ) {
        insertMemo(memo)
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
    @Query("SELECT * FROM memo WHERE evaluated = 0 ORDER BY createdAt")
    suspend fun unevaluatedMemos(): List<MemoWithDetails>

    @Query("UPDATE memo SET evaluated = 1 WHERE id = :id")
    suspend fun markEvaluated(id: String)

    @Query("UPDATE memo SET body = :body, updatedAt = :updatedAt WHERE id = :id")
    suspend fun updateBody(
        id: String,
        body: String,
        updatedAt: Long,
    )

    /** Marks the content as changed at [updatedAt], for example after an attachment was removed. */
    @Query("UPDATE memo SET updatedAt = :updatedAt WHERE id = :id")
    suspend fun touch(
        id: String,
        updatedAt: Long,
    )

    @Transaction
    @Query("SELECT * FROM memo ORDER BY createdAt")
    suspend fun allMemos(): List<MemoWithDetails>

    @Query("UPDATE memo SET syncedDigest = :digest WHERE id = :id")
    suspend fun setSyncedDigest(
        id: String,
        digest: String,
    )

    @Query("UPDATE attachment SET remote = 1 WHERE id = :id")
    suspend fun markAttachmentRemote(id: String)

    @Query("UPDATE memo SET archivedAt = :archivedAt, updatedAt = :archivedAt WHERE id = :id")
    suspend fun archive(
        id: String,
        archivedAt: Long,
    )

    @Delete
    suspend fun deleteAttachment(attachment: AttachmentEntity)

    @Query("DELETE FROM memo WHERE id = :id")
    suspend fun deleteMemo(id: String)

    @Transaction
    @Query("SELECT * FROM memo WHERE archivedAt IS NOT NULL AND archivedAt < :before")
    suspend fun archivedBefore(before: Long): List<MemoWithDetails>
}

@Dao
interface DeliveryDao {
    @Insert
    suspend fun insert(deliveries: List<DeliveryEntity>)

    @Upsert
    suspend fun upsert(delivery: DeliveryEntity)

    @Query("SELECT * FROM delivery WHERE id = :id")
    suspend fun get(id: String): DeliveryEntity?

    @Query("SELECT * FROM delivery WHERE memoId = :memoId")
    suspend fun forMemo(memoId: String): List<DeliveryEntity>

    @Query("SELECT * FROM delivery WHERE status = :status")
    suspend fun withStatus(status: String): List<DeliveryEntity>

    @Query("SELECT COUNT(*) FROM delivery WHERE status = :status")
    fun observeCount(status: String): Flow<Int>

    @Query("DELETE FROM delivery WHERE id = :id")
    suspend fun delete(id: String)
}

@Dao
interface DestinationDao {
    @Upsert
    suspend fun upsert(destination: DestinationEntity)

    @Query("SELECT * FROM destination ORDER BY name")
    fun observeAll(): Flow<List<DestinationEntity>>

    @Query("SELECT * FROM destination ORDER BY name")
    suspend fun all(): List<DestinationEntity>

    @Query("SELECT * FROM destination WHERE id = :id")
    suspend fun get(id: String): DestinationEntity?

    @Query("DELETE FROM destination WHERE id = :id")
    suspend fun delete(id: String)

    @Query("DELETE FROM destination")
    suspend fun deleteAll()

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insertAll(destinations: List<DestinationEntity>)
}

@Dao
interface RuleDao {
    @Upsert
    suspend fun upsert(rule: RuleEntity)

    @Query("SELECT * FROM rule ORDER BY priority")
    fun observeAll(): Flow<List<RuleEntity>>

    @Query("SELECT * FROM rule ORDER BY priority")
    suspend fun all(): List<RuleEntity>

    @Query("SELECT * FROM rule WHERE id = :id")
    suspend fun get(id: String): RuleEntity?

    @Query("DELETE FROM rule WHERE id = :id")
    suspend fun delete(id: String)

    @Query("DELETE FROM rule")
    suspend fun deleteAll()

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insertAll(rules: List<RuleEntity>)
}

@Dao
interface SyncDao {
    @Upsert
    suspend fun putTombstone(tombstone: TombstoneEntity)

    @Query("SELECT * FROM tombstone")
    suspend fun tombstones(): List<TombstoneEntity>

    @Query("DELETE FROM tombstone WHERE memoId = :memoId")
    suspend fun deleteTombstone(memoId: String)

    @Upsert
    suspend fun putMeta(meta: SyncMetaEntity)

    @Query("SELECT value FROM sync_meta WHERE name = :name")
    suspend fun meta(name: String): String?

    @Query("SELECT * FROM sync_meta")
    fun observeMeta(): Flow<List<SyncMetaEntity>>

    @Query("DELETE FROM sync_meta")
    suspend fun clearMeta()

    @Query("DELETE FROM tombstone")
    suspend fun clearTombstones()

    @Query("UPDATE memo SET syncedDigest = NULL")
    suspend fun forgetSyncedDigests()

    @Query("UPDATE attachment SET remote = 0")
    suspend fun forgetRemoteAttachments()
}
