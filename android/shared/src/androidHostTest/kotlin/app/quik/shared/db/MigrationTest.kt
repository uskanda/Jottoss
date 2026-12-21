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
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File

/** A database written by version 1 of the app opens in this version with its memos intact. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class MigrationTest {
    private val context: Context = ApplicationProvider.getApplicationContext()

    /** Builds a version 1 file from the schema Room exported for it. */
    private fun createVersion1(file: File) {
        val schema =
            Json
                .parseToJsonElement(
                    File("schemas/app.quik.shared.db.QuikDatabase/1.json").readText(),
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
            sqlite.execSQL(
                "INSERT INTO memo (id, body, createdAt, entryPoint, sourceApp, evaluated, archivedAt) VALUES ('m1', '前の版のメモ', 42, 'SHARE', NULL, 1, NULL)",
            )
            sqlite.execSQL(
                "INSERT INTO attachment (id, memoId, path, mimeType, fileName, sizeBytes) VALUES ('a1', 'm1', '/files/a.png', 'image/png', 'a.png', 3)",
            )
            sqlite.execSQL(
                "INSERT INTO delivery (id, memoId, destinationId, ruleId, status, attempts, lastError, sentAt) VALUES ('d1', 'm1', 'dest', NULL, 'FAILED', 5, 'HTTP 503', NULL)",
            )
            sqlite.version = 1
        }
    }

    @Test
    fun version1MemosSurviveAndStartUnsynced() =
        runBlocking {
            val file = File(context.cacheDir, "v1.db").apply { delete() }
            createVersion1(file)

            val db = DatabaseFactory.atPath(context, file.absolutePath, AndroidSQLiteDriver())
            try {
                val memo = db.memoDao().getMemo("m1")!!
                assertEquals("前の版のメモ", memo.memo.body)
                assertEquals(0L, memo.memo.updatedAt)
                assertNull(memo.memo.syncedDigest)
                assertFalse(memo.attachments.single().remote)
                assertEquals("FAILED", memo.deliveries.single().status)

                db.syncDao().putTombstone(TombstoneEntity("gone", 1))
                db.syncDao().putMeta(SyncMetaEntity("cursor", "3"))
                assertEquals("3", db.syncDao().meta("cursor"))
                assertTrue(db.syncDao().tombstones().isNotEmpty())
            } finally {
                db.close()
            }
        }
}
