package app.quik.shared.db

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import androidx.sqlite.driver.AndroidSQLiteDriver
import androidx.test.core.app.ApplicationProvider
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File

/** A database written by an older version of the app opens in this one, and nothing written before is lost. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class MigrationTest {
    private val context: Context = ApplicationProvider.getApplicationContext()

    /** Builds a file of [version] from the schema Room exported for it, then runs [fill] on it. */
    private fun create(
        file: File,
        version: Int,
        fill: (SQLiteDatabase) -> Unit,
    ) {
        val schema =
            Json
                .parseToJsonElement(
                    File("schemas/app.quik.shared.db.QuikDatabase/$version.json").readText(),
                ).jsonObject["database"]!!
                .jsonObject
        SQLiteDatabase.openOrCreateDatabase(file, null).use { sqlite ->
            schema["entities"]!!.jsonArray.forEach { entity ->
                val table = entity.jsonObject["tableName"]!!.jsonPrimitive.content
                sqlite.execSQL(
                    entity.jsonObject["createSql"]!!
                        .jsonPrimitive.content
                        .replace("\${TABLE_NAME}", table),
                )
                entity.jsonObject["indices"]?.jsonArray?.forEach { index ->
                    sqlite.execSQL(
                        index.jsonObject["createSql"]!!
                            .jsonPrimitive.content
                            .replace("\${TABLE_NAME}", table),
                    )
                }
            }
            schema["setupQueries"]!!.jsonArray.forEach { sqlite.execSQL(it.jsonPrimitive.content) }
            fill(sqlite)
            sqlite.version = version
        }
    }

    private fun open(file: File) = DatabaseFactory.atPath(context, file.absolutePath, AndroidSQLiteDriver())

    @Test
    fun version2MemosStayAndWaitToBeSentOnce() =
        runBlocking {
            val file = File(context.cacheDir, "v2.db").apply { delete() }
            create(file, 2) { sqlite ->
                sqlite.execSQL(
                    "INSERT INTO memo (id, body, createdAt, entryPoint, sourceApp, evaluated, archivedAt, updatedAt, syncedDigest) " +
                        "VALUES ('m1', '送ったメモ', 10, 'SHARE', 'com.example', 1, NULL, 20, 'digest')",
                )
                sqlite.execSQL(
                    "INSERT INTO memo (id, body, createdAt, entryPoint, sourceApp, evaluated, archivedAt, updatedAt, syncedDigest) " +
                        "VALUES ('m2', 'まだ送っていないメモ', 30, 'WIDGET', NULL, 0, 35, 0, NULL)",
                )
                sqlite.execSQL(
                    "INSERT INTO attachment (id, memoId, path, mimeType, fileName, sizeBytes, remote) " +
                        "VALUES ('a1', 'm2', '/files/a.png', 'image/png', 'a.png', 3, 0)",
                )
                sqlite.execSQL(
                    "INSERT INTO delivery (id, memoId, destinationId, ruleId, status, attempts, lastError, sentAt) " +
                        "VALUES ('d1', 'm1', 'dest', NULL, 'FAILED', 5, 'HTTP 503', NULL)",
                )
                sqlite.execSQL("INSERT INTO tombstone (memoId, deletedAt) VALUES ('gone', 40)")
                sqlite.execSQL("INSERT INTO sync_meta (name, value) VALUES ('cursor', '99')")
            }

            val db = open(file)
            try {
                val first = db.memoDao().getMemo("m1")!!.memo
                assertEquals("送ったメモ", first.body)
                assertEquals(20L, first.updatedAt)
                assertEquals("com.example", first.sourceApp)
                val second = db.memoDao().getMemo("m2")!!
                assertEquals(35L, second.memo.archivedAt)
                // An update time of zero meant "never changed"; the creation time stands in for it.
                assertEquals(30L, second.memo.updatedAt)
                assertEquals("/files/a.png", second.attachments.single().path)

                val outbox = db.outboxDao().all()
                assertEquals(
                    listOf(OutboxKind.LEGACY_PUSH to "m1", OutboxKind.LEGACY_PUSH to "m2", OutboxKind.LEGACY_DELETE to "gone"),
                    outbox.map { it.kind to it.targetId },
                )
                // The first pull reads every memo again, tags included.
                assertNull(db.metaDao().get(MetaKey.CURSOR))
            } finally {
                db.close()
            }
        }

    @Test
    fun version3TasksAndUnsentChangesStay() =
        runBlocking {
            val file = File(context.cacheDir, "v3.db").apply { delete() }
            create(file, 3) { sqlite ->
                sqlite.execSQL(
                    "INSERT INTO task (id, title, memo, status, hardDue, softTarget, tags, createdAt, sourceMemoId) " +
                        "VALUES ('t1', '仏花を買う', NULL, 'active', '2027-01-19', NULL, '家', '2026-12-29T00:00:00.000Z', NULL)",
                )
                sqlite.execSQL(
                    "INSERT INTO outbox (kind, targetId, payload, createdAt) VALUES ('PATCH_TASK', 't1', '{\"status\":\"done\"}', 50)",
                )
            }

            val db = open(file)
            try {
                val task = db.taskDao().get("t1")!!
                assertEquals("2027-01-19", task.hardDue)
                assertNull(task.recurrenceLabel)
                assertEquals(
                    OutboxKind.PATCH_TASK,
                    db
                        .outboxDao()
                        .all()
                        .single()
                        .kind,
                )
            } finally {
                db.close()
            }
        }

    @Test
    fun version1MemosComeThroughBothSteps() =
        runBlocking {
            val file = File(context.cacheDir, "v1.db").apply { delete() }
            create(file, 1) { sqlite ->
                sqlite.execSQL(
                    "INSERT INTO memo (id, body, createdAt, entryPoint, sourceApp, evaluated, archivedAt) " +
                        "VALUES ('m1', '前の版のメモ', 42, 'SHARE', NULL, 1, NULL)",
                )
                sqlite.execSQL(
                    "INSERT INTO attachment (id, memoId, path, mimeType, fileName, sizeBytes) " +
                        "VALUES ('a1', 'm1', '/files/a.png', 'image/png', 'a.png', 3)",
                )
            }

            val db = open(file)
            try {
                val memo = db.memoDao().getMemo("m1")!!
                assertEquals("前の版のメモ", memo.memo.body)
                assertEquals(42L, memo.memo.updatedAt)
                assertEquals(1, memo.attachments.size)
                assertTrue(db.outboxDao().all().any { it.kind == OutboxKind.LEGACY_PUSH && it.targetId == "m1" })
            } finally {
                db.close()
            }
        }
}
