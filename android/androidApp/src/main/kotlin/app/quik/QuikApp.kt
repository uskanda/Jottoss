package app.quik

import android.app.Activity
import android.app.Application
import android.content.Context
import android.os.Bundle
import app.quik.net.Connectivity
import app.quik.shared.capture.AttachmentStore
import app.quik.shared.data.AttachmentFiles
import app.quik.shared.data.MemoStore
import app.quik.shared.data.Replicator
import app.quik.shared.db.DatabaseFactory
import app.quik.shared.db.QuikDatabase
import app.quik.shared.library.LibraryStore
import app.quik.shared.security.KeystoreCipher
import app.quik.shared.sync.BlobFile
import app.quik.shared.sync.HttpJottossApi
import app.quik.shared.sync.JottossApi
import app.quik.shared.sync.SyncSettingsStore
import app.quik.shared.task.SearchStore
import app.quik.shared.task.TodayStore
import app.quik.shared.task.newTaskId
import io.ktor.client.HttpClient
import io.ktor.client.engine.okhttp.OkHttp
import io.ktor.client.plugins.HttpTimeout
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.launch
import java.io.File
import java.util.UUID

/** Wires the app's long-lived objects together. */
class AppContainer(
    context: Context,
) {
    private val appContext = context.applicationContext

    /** Outlives screens: sending and other work that must finish after an Activity closes runs here. */
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    val db: QuikDatabase by lazy { DatabaseFactory.create(appContext) }
    val attachments by lazy { AttachmentStore(appContext) }

    /** The server's URL and the Cloudflare Access service token, encrypted with a key that stays on the device. */
    val serverSettings by lazy {
        val file = File(appContext.filesDir, "sync-settings.bin")
        SyncSettingsStore(
            KeystoreCipher(),
            object : BlobFile {
                override fun read(): ByteArray? = file.takeIf { it.exists() }?.readBytes()

                override fun write(data: ByteArray) = file.writeBytes(data)

                override fun delete() {
                    file.delete()
                }
            },
        )
    }

    /** Redirects are not followed: Cloudflare Access answers a wrong service token with one (see HttpJottossApi). */
    private val http by lazy {
        HttpClient(OkHttp) {
            followRedirects = false
            install(HttpTimeout)
        }
    }

    private val httpApi by lazy { HttpJottossApi(http, settings = { serverSettings.load() }) }

    /** The server, or null while none is set up. */
    val api: () -> JottossApi? = { httpApi.takeIf { serverSettings.load() != null } }

    private val files =
        object : AttachmentFiles {
            override fun read(path: String): ByteArray? = File(path).takeIf { it.exists() }?.readBytes()

            override fun remove(path: String) = attachments.remove(path)

            override fun release(
                path: String,
                attachmentId: String,
            ) {
                val cache = File(appContext.cacheDir, RemoteFiles.FOLDER).apply { mkdirs() }
                File(path).renameTo(File(cache, attachmentId))
            }
        }

    val replicator by lazy { Replicator(db, files, { System.currentTimeMillis() }, api) }

    /** Files of the server's attachments, fetched when a screen shows them. */
    val remoteFiles by lazy { RemoteFiles(appContext, api) }

    /** Sends what waits in the outbox, without waiting for it. */
    fun send() {
        scope.launch { replicator.flush() }
    }

    /** Sends what waits, then reads the server's changes. */
    fun refresh() {
        scope.launch { replicator.refresh() }
    }

    private val newTaskId = { newTaskId(System.currentTimeMillis()) }

    val memos by lazy {
        MemoStore(db, replicator, { System.currentTimeMillis() }, { UUID.randomUUID().toString() }, files, ::send, newTaskId)
    }
    val today by lazy { TodayStore(db, replicator, api, { System.currentTimeMillis() }, newTaskId, ::send, ::refresh) }
    val search by lazy { SearchStore(api, db) }
    val library by lazy { LibraryStore { httpApi.takeIf { serverSettings.load() != null } } }

    val connectivity by lazy { Connectivity(appContext, scope) }
}

class QuikApp : Application() {
    lateinit var container: AppContainer
        private set

    /** Activities of this app on screen; above zero, the app is in the foreground. */
    private var started = 0

    override fun onCreate() {
        super.onCreate()
        container = AppContainer(this)
        registerActivityLifecycleCallbacks(ForegroundWatcher())
        container.scope.launch { refreshWhenBackOnline() }
    }

    /**
     * Changes made while offline go out when the app comes to the foreground with a network (docs/android.md,
     * "通信できないとき"). Nothing is sent in the background.
     */
    private inner class ForegroundWatcher : ActivityLifecycleCallbacks {
        override fun onActivityStarted(activity: Activity) {
            if (started++ == 0) container.refresh()
        }

        override fun onActivityStopped(activity: Activity) {
            started--
        }

        override fun onActivityCreated(
            activity: Activity,
            savedInstanceState: Bundle?,
        ) = Unit

        override fun onActivityResumed(activity: Activity) = Unit

        override fun onActivityPaused(activity: Activity) = Unit

        override fun onActivitySaveInstanceState(
            activity: Activity,
            outState: Bundle,
        ) = Unit

        override fun onActivityDestroyed(activity: Activity) = Unit
    }

    private suspend fun refreshWhenBackOnline() {
        container.connectivity.online
            .drop(1)
            .filter { it && started > 0 }
            .collect { container.refresh() }
    }
}

val Context.container: AppContainer get() = (applicationContext as QuikApp).container
