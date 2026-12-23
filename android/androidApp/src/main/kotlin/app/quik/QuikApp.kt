package app.quik

import android.app.Application
import android.content.Context
import app.quik.drive.GoogleAuthorization
import app.quik.media.MediaStoreLibrary
import app.quik.net.Connectivity
import app.quik.notify.AndroidNotifier
import app.quik.shared.capture.AttachmentStore
import app.quik.shared.db.DatabaseFactory
import app.quik.shared.db.QuikDatabase
import app.quik.shared.delivery.Connector
import app.quik.shared.delivery.DeliveryRunner
import app.quik.shared.delivery.DestinationRepository
import app.quik.shared.googledrive.GoogleDriveConnector
import app.quik.shared.inbox.DeliveryScheduler
import app.quik.shared.inbox.InboxNotifier
import app.quik.shared.inbox.InboxService
import app.quik.shared.llm.ClaudeRuleJudge
import app.quik.shared.llm.JudgeResult
import app.quik.shared.llm.LlmRouting
import app.quik.shared.llm.LlmSettingsStore
import app.quik.shared.llm.UnavailableReason
import app.quik.shared.localmedia.LocalMediaConnector
import app.quik.shared.model.DestinationConfig
import app.quik.shared.notion.NotionConnector
import app.quik.shared.security.KeystoreCipher
import app.quik.shared.sync.AttachmentFiles
import app.quik.shared.sync.BlobFile
import app.quik.shared.sync.HttpSyncApi
import app.quik.shared.sync.SyncEngine
import app.quik.shared.sync.SyncSettingsStore
import app.quik.shared.task.HttpTaskApi
import app.quik.shared.task.SearchStore
import app.quik.shared.task.TaskCache
import app.quik.shared.task.TaskMaker
import app.quik.shared.task.TodayStore
import app.quik.shared.task.newTaskId
import app.quik.shared.todoist.TodoistConnector
import app.quik.shared.webhook.WebhookConnector
import app.quik.shared.xpost.HttpXMediaDownloader
import app.quik.shared.xpost.ServerXPostReader
import app.quik.shared.xpost.XApiPostReader
import app.quik.shared.xpost.XFailure
import app.quik.shared.xpost.XImport
import app.quik.shared.xpost.XReadResult
import app.quik.shared.xpost.XSettingsStore
import app.quik.shared.xpost.XSourcePostReader
import app.quik.work.RetentionWorker
import app.quik.work.SyncWork
import app.quik.work.WorkManagerDeliveryScheduler
import app.quik.work.WorkManagerJudgeScheduler
import app.quik.work.WorkManagerXImportScheduler
import io.ktor.client.HttpClient
import io.ktor.client.engine.okhttp.OkHttp
import io.ktor.client.plugins.HttpTimeout
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.conflate
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.launch
import java.io.File
import java.util.UUID

/** Wires the app's long-lived objects together. */
class AppContainer(
    context: Context,
) {
    private val appContext = context.applicationContext

    /** Outlives screens: evaluation and other work that must finish after an Activity closes runs here. */
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    val db: QuikDatabase by lazy { DatabaseFactory.create(appContext) }
    val attachments by lazy { AttachmentStore(appContext) }

    val scheduler: DeliveryScheduler by lazy { WorkManagerDeliveryScheduler(appContext) }
    val notifier: InboxNotifier by lazy { AndroidNotifier(appContext, { db }, scope) }

    val destinations by lazy { DestinationRepository(db, KeystoreCipher()) }
    val http by lazy { HttpClient(OkHttp) }
    private val webhook by lazy { WebhookConnector(http) { path -> File(path).readBytes() } }
    private val todoist by lazy { TodoistConnector(http) }
    private val notion by lazy { NotionConnector(http) { path -> File(path).readBytes() } }

    /** The Google grant for Drive; the destination screen asks for it and the Drive connector reads tokens from it. */
    val googleAuthorization by lazy { GoogleAuthorization(appContext) }
    private val googleDrive by lazy { GoogleDriveConnector(http, { path -> File(path).readBytes() }, googleAuthorization) }

    private val localMedia by lazy { LocalMediaConnector({ path -> File(path).readBytes() }, MediaStoreLibrary(appContext)) }

    fun connectorFor(config: DestinationConfig): Connector =
        when (config) {
            is DestinationConfig.Webhook -> webhook
            is DestinationConfig.Todoist -> todoist
            is DestinationConfig.Notion -> notion
            is DestinationConfig.GoogleDrive -> googleDrive
            is DestinationConfig.LocalMedia -> localMedia
        }

    val deliveries by lazy {
        DeliveryRunner(db, destinations, ::connectorFor, { System.currentTimeMillis() }, notifier)
    }

    val syncSettings by lazy {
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

    /**
     * Redirects are not followed: Cloudflare Access answers a wrong service token with one (see HttpSyncApi).
     * OkHttp waits 10 seconds for an answer by default; the server can take longer for a request of many memos.
     */
    private val syncHttp by lazy {
        HttpClient(OkHttp) {
            followRedirects = false
            install(HttpTimeout) {
                requestTimeoutMillis = SYNC_TIMEOUT_MILLIS
                socketTimeoutMillis = SYNC_TIMEOUT_MILLIS
            }
        }
    }

    val sync by lazy {
        SyncEngine(
            db = db,
            inbox = inbox,
            files =
                object : AttachmentFiles {
                    override fun read(path: String): ByteArray? = File(path).takeIf { it.exists() }?.readBytes()

                    override fun write(
                        fileName: String,
                        data: ByteArray,
                    ): String = attachments.save(fileName, data)

                    override fun remove(path: String) = attachments.remove(path)
                },
            clock = { System.currentTimeMillis() },
            api = { syncSettings.load()?.let { HttpSyncApi(syncHttp, it) } },
        )
    }

    val inbox: InboxService by lazy {
        InboxService(
            db = db,
            clock = { System.currentTimeMillis() },
            ids = { UUID.randomUUID().toString() },
            scheduler = scheduler,
            notifier = notifier,
            files = { path -> attachments.remove(path) },
            llm = llm,
            x = x,
        )
    }

    val connectivity by lazy { Connectivity(appContext, scope) }

    // Tasks live on the server (docs/android.md, "タスク"); the device keeps only the last lists it read.
    private val taskApi by lazy { HttpTaskApi(serverHttp, settings = { syncSettings.load() }) }
    private val taskCache by lazy {
        val file = File(appContext.filesDir, "tasks.json")
        TaskCache(
            object : BlobFile {
                override fun read(): ByteArray? = file.takeIf { it.exists() }?.readBytes()

                override fun write(data: ByteArray) = file.writeBytes(data)

                override fun delete() {
                    file.delete()
                }
            },
            settings = { syncSettings.load() },
        )
    }
    private val newTaskId = { newTaskId(System.currentTimeMillis()) }
    val today by lazy { TodayStore(taskApi, taskCache, { System.currentTimeMillis() }, newTaskId) }
    val search by lazy { SearchStore(taskApi, taskCache, { System.currentTimeMillis() }) }
    val taskMaker by lazy { TaskMaker(inbox, taskApi, sync = { sync.run() }, newId = newTaskId) }

    // X post import (add-x-post-media). The settings, Bearer Token included, stay in this file: never in the settings file or sync.
    val xSettings by lazy {
        val file = File(appContext.filesDir, "x-settings.bin")
        XSettingsStore(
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

    private val xHttp by lazy { HttpClient(OkHttp) { install(HttpTimeout) { requestTimeoutMillis = X_TIMEOUT_MILLIS } } }

    // Like syncHttp, it must not follow Cloudflare Access's redirect to its sign-in page. The callers set the timeout.
    private val serverHttp by lazy {
        HttpClient(OkHttp) {
            followRedirects = false
            install(HttpTimeout)
        }
    }

    private val x by lazy {
        val api =
            XSourcePostReader(
                settings = { xSettings.load() },
                server = ServerXPostReader(serverHttp, settings = { xSettings.load() }, sync = { syncSettings.load() }),
                api = XApiPostReader(xHttp, settings = { xSettings.load() }),
            )
        val status = AppSettings(appContext)
        XImport(
            reader = { id ->
                api.read(id).also { result ->
                    // The settings screen shows why the last import failed (app-settings spec).
                    when {
                        result is XReadResult.Read -> status.xLastError = null
                        result is XReadResult.Unavailable && result.reason != XFailure.NOT_CONFIGURED ->
                            status.xLastError = result.message
                    }
                }
            },
            downloader = HttpXMediaDownloader(xHttp),
            files = { fileName, data -> attachments.save(fileName, data) },
            scheduler = WorkManagerXImportScheduler(appContext),
        )
    }

    // LLM routing (add-llm-routing). The settings, API key included, stay in this file: never in the settings file or sync.
    val llmSettings by lazy {
        val file = File(appContext.filesDir, "llm-settings.bin")
        LlmSettingsStore(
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

    private val llmHttp by lazy { HttpClient(OkHttp) { install(HttpTimeout) { requestTimeoutMillis = LLM_TIMEOUT_MILLIS } } }

    private val llm by lazy {
        val claude = ClaudeRuleJudge(llmHttp, settings = { llmSettings.load() })
        val status = AppSettings(appContext)
        LlmRouting(
            judge = { memo, candidates ->
                claude.judge(memo, candidates).also { result ->
                    // The settings screen shows why the last judgement was not obtained (app-settings spec).
                    when {
                        result is JudgeResult.Matched -> status.llmLastError = null
                        result is JudgeResult.Unavailable && result.reason != UnavailableReason.NOT_CONFIGURED ->
                            status.llmLastError = result.message
                    }
                }
            },
            scheduler = WorkManagerJudgeScheduler(appContext),
        )
    }

    private companion object {
        const val LLM_TIMEOUT_MILLIS = 60_000L
        const val X_TIMEOUT_MILLIS = 120_000L
        const val SYNC_TIMEOUT_MILLIS = 60_000L
    }
}

class QuikApp : Application() {
    lateinit var container: AppContainer
        private set

    override fun onCreate() {
        super.onCreate()
        val processStart = System.currentTimeMillis()
        container = AppContainer(this)
        container.scope.launch { container.inbox.evaluatePending(createdBefore = processStart) }
        RetentionWorker.schedule(this)
        SyncWork.schedulePeriodic(this)
        container.scope.launch { syncWhenMemosChange() }
    }

    /**
     * Asks for a sync shortly after memos or their deliveries change. Capture, routing and sending all happen in
     * this process, so watching the database here sees every change (add-web-sync design.md, decision 6).
     */
    private suspend fun syncWhenMemosChange() {
        val memos = container.db.memoDao()
        combine(memos.observeInbox(), memos.observeArchive()) { inbox, archive -> inbox to archive }
            .drop(1)
            .conflate()
            .collect {
                delay(SYNC_DELAY_MILLIS)
                SyncWork.requestNow(this)
            }
    }

    private companion object {
        const val SYNC_DELAY_MILLIS = 2_000L
    }
}

val Context.container: AppContainer get() = (applicationContext as QuikApp).container
