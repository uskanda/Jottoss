package app.quik.shared.db

import android.content.Context
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.sqlite.SQLiteDriver
import androidx.sqlite.driver.bundled.BundledSQLiteDriver
import kotlinx.coroutines.Dispatchers

object DatabaseFactory {
    fun create(context: Context): QuikDatabase =
        Room
            .databaseBuilder<QuikDatabase>(context.applicationContext, context.getDatabasePath("quik.db").absolutePath)
            .configure()
            .build()

    /** A database file at [path]; tests use it to open a file written by an older version. */
    fun atPath(
        context: Context,
        path: String,
        driver: SQLiteDriver = BundledSQLiteDriver(),
    ): QuikDatabase =
        Room
            .databaseBuilder<QuikDatabase>(context.applicationContext, path)
            .configure(driver)
            .build()

    /** An in-memory database. Tests on the JVM pass the framework driver, which needs no native library. */
    fun inMemory(
        context: Context,
        driver: SQLiteDriver = BundledSQLiteDriver(),
    ): QuikDatabase =
        Room
            .inMemoryDatabaseBuilder<QuikDatabase>(context.applicationContext)
            .configure(driver)
            .build()

    private fun RoomDatabase.Builder<QuikDatabase>.configure(driver: SQLiteDriver = BundledSQLiteDriver()) =
        setDriver(driver)
            .addMigrations(MIGRATION_1_2, MIGRATION_2_3, MIGRATION_3_4)
            .setQueryCoroutineContext(Dispatchers.IO)
}
