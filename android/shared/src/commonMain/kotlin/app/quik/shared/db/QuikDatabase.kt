package app.quik.shared.db

import androidx.room.ConstructedBy
import androidx.room.Database
import androidx.room.RoomDatabase
import androidx.room.RoomDatabaseConstructor
import androidx.room.immediateTransaction
import androidx.room.migration.Migration
import androidx.room.useWriterConnection
import androidx.sqlite.SQLiteConnection
import androidx.sqlite.execSQL

@Database(
    entities = [
        MemoEntity::class,
        AttachmentEntity::class,
        DeliveryEntity::class,
        DestinationEntity::class,
        RuleEntity::class,
        TombstoneEntity::class,
        SyncMetaEntity::class,
    ],
    version = 2,
)
@ConstructedBy(QuikDatabaseConstructor::class)
abstract class QuikDatabase : RoomDatabase() {
    abstract fun memoDao(): MemoDao

    abstract fun deliveryDao(): DeliveryDao

    abstract fun destinationDao(): DestinationDao

    abstract fun ruleDao(): RuleDao

    abstract fun syncDao(): SyncDao
}

/** Version 2 adds what sync needs: change times, the synced digest, and the tombstone and sync_meta tables. */
val MIGRATION_1_2 =
    object : Migration(1, 2) {
        override fun migrate(connection: SQLiteConnection) {
            connection.execSQL("ALTER TABLE memo ADD COLUMN updatedAt INTEGER NOT NULL DEFAULT 0")
            connection.execSQL("ALTER TABLE memo ADD COLUMN syncedDigest TEXT")
            connection.execSQL("ALTER TABLE attachment ADD COLUMN remote INTEGER NOT NULL DEFAULT 0")
            connection.execSQL(
                "CREATE TABLE IF NOT EXISTS tombstone (memoId TEXT NOT NULL, deletedAt INTEGER NOT NULL, PRIMARY KEY(memoId))",
            )
            connection.execSQL("CREATE TABLE IF NOT EXISTS sync_meta (name TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(name))")
        }
    }

@Suppress("KotlinNoActualForExpect")
expect object QuikDatabaseConstructor : RoomDatabaseConstructor<QuikDatabase> {
    override fun initialize(): QuikDatabase
}

/** Runs [block] in one write transaction. */
suspend fun <R> QuikDatabase.inTransaction(block: suspend () -> R): R = useWriterConnection { it.immediateTransaction { block() } }
