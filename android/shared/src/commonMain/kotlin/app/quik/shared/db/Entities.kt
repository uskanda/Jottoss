package app.quik.shared.db

import androidx.room.ColumnInfo
import androidx.room.Embedded
import androidx.room.Entity
import androidx.room.ForeignKey
import androidx.room.Index
import androidx.room.PrimaryKey
import androidx.room.Relation

@Entity(tableName = "memo", indices = [Index("archivedAt"), Index("evaluated")])
data class MemoEntity(
    @PrimaryKey val id: String,
    val body: String,
    val createdAt: Long,
    val entryPoint: String,
    val sourceApp: String?,
    val evaluated: Boolean,
    val archivedAt: Long?,
    /** When the body or attachments last changed; 0 means never since creation. Sync keeps the newer side. */
    @ColumnInfo(defaultValue = "0") val updatedAt: Long = 0,
    /** Digest of the content last agreed with the sync server; null when the memo was never synced. */
    val syncedDigest: String? = null,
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
    val path: String,
    val mimeType: String,
    val fileName: String,
    val sizeBytes: Long,
    /** True when the file is also stored on the sync server. */
    @ColumnInfo(defaultValue = "0") val remote: Boolean = false,
)

@Entity(
    tableName = "delivery",
    foreignKeys = [
        ForeignKey(
            entity = MemoEntity::class,
            parentColumns = ["id"],
            childColumns = ["memoId"],
            onDelete = ForeignKey.CASCADE,
        ),
    ],
    indices = [Index("memoId"), Index("status")],
)
data class DeliveryEntity(
    @PrimaryKey val id: String,
    val memoId: String,
    val destinationId: String,
    val ruleId: String?,
    val status: String,
    val attempts: Int,
    val lastError: String?,
    val sentAt: Long?,
)

@Entity(tableName = "destination")
data class DestinationEntity(
    @PrimaryKey val id: String,
    val name: String,
    /** JSON of the connector-specific config, with a `type` discriminator. */
    val configJson: String,
    /** Secrets encrypted with the device key; null when the destination has none. */
    val secretsCipher: ByteArray?,
    val needsSecretInput: Boolean,
) {
    override fun equals(other: Any?): Boolean =
        other is DestinationEntity &&
            id == other.id &&
            name == other.name &&
            configJson == other.configJson &&
            secretsCipher.contentEqualsNullable(other.secretsCipher) &&
            needsSecretInput == other.needsSecretInput

    override fun hashCode(): Int = id.hashCode()
}

private fun ByteArray?.contentEqualsNullable(other: ByteArray?): Boolean =
    if (this == null || other == null) this === other else contentEquals(other)

@Entity(tableName = "rule", indices = [Index("priority")])
data class RuleEntity(
    @PrimaryKey val id: String,
    val name: String,
    val enabled: Boolean,
    val priority: Int,
    /** JSON array of conditions, see ConditionCodec. */
    val conditionsJson: String,
    val destinationId: String,
    val sendMode: String,
    val continueEvaluation: Boolean,
)

/** A memo deleted here after it was synced; kept until the deletion reaches the server. */
@Entity(tableName = "tombstone")
data class TombstoneEntity(
    @PrimaryKey val memoId: String,
    val deletedAt: Long,
)

/** Small values the sync keeps between runs, see SyncMeta. */
@Entity(tableName = "sync_meta")
data class SyncMetaEntity(
    @PrimaryKey val name: String,
    val value: String,
)

/** A memo with everything the Inbox shows about it. */
data class MemoWithDetails(
    @Embedded val memo: MemoEntity,
    @Relation(parentColumn = "id", entityColumn = "memoId")
    val attachments: List<AttachmentEntity>,
    @Relation(parentColumn = "id", entityColumn = "memoId")
    val deliveries: List<DeliveryEntity>,
)
