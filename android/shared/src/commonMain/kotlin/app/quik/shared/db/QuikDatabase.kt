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
        TaskEntity::class,
        OutboxEntity::class,
        SyncMetaEntity::class,
    ],
    version = 4,
)
@ConstructedBy(QuikDatabaseConstructor::class)
abstract class QuikDatabase : RoomDatabase() {
    abstract fun memoDao(): MemoDao

    abstract fun taskDao(): TaskDao

    abstract fun outboxDao(): OutboxDao

    abstract fun metaDao(): MetaDao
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

/**
 * Version 3 makes the server the place memos live (docs/android.md, "データの置き場所"): the device keeps a copy and an
 * outbox. Rules, destinations and sends go; sending is the server's work now.
 *
 * Nothing written before the update may be lost, and the device cannot tell which memos the old sync had sent. So every
 * memo goes into the outbox once, to be sent with the old sync, where the side changed last wins; deletions not yet sent
 * go too. The cursor is forgotten, so the first pull brings the whole copy, tags included.
 */
val MIGRATION_2_3 =
    object : Migration(2, 3) {
        override fun migrate(connection: SQLiteConnection) {
            connection.execSQL(
                "CREATE TABLE IF NOT EXISTS `outbox` (`seq` INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, `kind` TEXT NOT NULL, " +
                    "`targetId` TEXT NOT NULL, `payload` TEXT NOT NULL, `createdAt` INTEGER NOT NULL, " +
                    "`attempts` INTEGER NOT NULL DEFAULT 0, `lastError` TEXT, `failed` INTEGER NOT NULL DEFAULT 0)",
            )
            connection.execSQL("CREATE INDEX IF NOT EXISTS `index_outbox_targetId` ON `outbox` (`targetId`)")
            connection.execSQL(
                "INSERT INTO outbox (kind, targetId, payload, createdAt) " +
                    "SELECT '${OutboxKind.LEGACY_PUSH}', id, '', createdAt FROM memo ORDER BY createdAt, id",
            )
            connection.execSQL(
                "INSERT INTO outbox (kind, targetId, payload, createdAt) " +
                    "SELECT '${OutboxKind.LEGACY_DELETE}', memoId, '', deletedAt FROM tombstone ORDER BY deletedAt",
            )

            connection.execSQL(
                "CREATE TABLE IF NOT EXISTS `memo_new` (`id` TEXT NOT NULL, `body` TEXT NOT NULL, `createdAt` INTEGER NOT NULL, " +
                    "`entryPoint` TEXT NOT NULL, `sourceApp` TEXT, `archivedAt` INTEGER, `updatedAt` INTEGER NOT NULL, " +
                    "`tags` TEXT NOT NULL DEFAULT '', PRIMARY KEY(`id`))",
            )
            connection.execSQL(
                "INSERT INTO memo_new (id, body, createdAt, entryPoint, sourceApp, archivedAt, updatedAt, tags) " +
                    "SELECT id, body, createdAt, entryPoint, sourceApp, archivedAt, MAX(createdAt, updatedAt), '' FROM memo",
            )
            // The files are kept aside without a foreign key while the memo table is replaced, so that nothing cascades,
            // then put back in a table that points to the new one.
            connection.execSQL(
                "CREATE TABLE `attachment_kept` AS SELECT id, memoId, path, mimeType, fileName, sizeBytes, remote FROM attachment",
            )
            listOf("delivery", "attachment", "rule", "destination", "tombstone", "memo").forEach {
                connection.execSQL("DROP TABLE IF EXISTS `$it`")
            }
            connection.execSQL("ALTER TABLE memo_new RENAME TO memo")
            connection.execSQL(
                "CREATE TABLE IF NOT EXISTS `attachment` (`id` TEXT NOT NULL, `memoId` TEXT NOT NULL, `path` TEXT, " +
                    "`mimeType` TEXT NOT NULL, `fileName` TEXT NOT NULL, `sizeBytes` INTEGER NOT NULL, " +
                    "`remote` INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(`id`), " +
                    "FOREIGN KEY(`memoId`) REFERENCES `memo`(`id`) ON UPDATE NO ACTION ON DELETE CASCADE )",
            )
            connection.execSQL(
                "INSERT INTO attachment (id, memoId, path, mimeType, fileName, sizeBytes, remote) " +
                    "SELECT id, memoId, path, mimeType, fileName, sizeBytes, remote FROM attachment_kept",
            )
            connection.execSQL("DROP TABLE `attachment_kept`")
            connection.execSQL("CREATE INDEX IF NOT EXISTS `index_memo_archivedAt` ON `memo` (`archivedAt`)")
            connection.execSQL("CREATE INDEX IF NOT EXISTS `index_attachment_memoId` ON `attachment` (`memoId`)")

            connection.execSQL(
                "CREATE TABLE IF NOT EXISTS `task` (`id` TEXT NOT NULL, `title` TEXT NOT NULL, `memo` TEXT, `status` TEXT NOT NULL, " +
                    "`hardDue` TEXT, `softTarget` TEXT, `tags` TEXT NOT NULL, `createdAt` TEXT NOT NULL, `sourceMemoId` TEXT, " +
                    "PRIMARY KEY(`id`))",
            )
            connection.execSQL("DELETE FROM sync_meta")
        }
    }

/** Version 4 keeps how a task repeats. The next pull fills it in. */
val MIGRATION_3_4 =
    object : Migration(3, 4) {
        override fun migrate(connection: SQLiteConnection) {
            listOf("recurrence", "recurrenceLabel", "showFrom").forEach {
                connection.execSQL("ALTER TABLE task ADD COLUMN $it TEXT")
            }
        }
    }

@Suppress("KotlinNoActualForExpect")
expect object QuikDatabaseConstructor : RoomDatabaseConstructor<QuikDatabase> {
    override fun initialize(): QuikDatabase
}

/** Runs [block] in one write transaction. */
suspend fun <R> QuikDatabase.inTransaction(block: suspend () -> R): R = useWriterConnection { it.immediateTransaction { block() } }
