package app.quik.shared.googledrive

import app.quik.shared.delivery.SendResult
import app.quik.shared.model.Attachment
import app.quik.shared.model.ConditionCodec
import app.quik.shared.model.Delivery
import app.quik.shared.model.DeliveryStatus
import app.quik.shared.model.DestinationConfig
import app.quik.shared.model.EntryPoint
import app.quik.shared.model.Memo
import app.quik.shared.model.Secrets
import app.quik.shared.settings.secretNames
import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.client.request.HttpRequestData
import io.ktor.http.HttpMethod
import io.ktor.http.HttpStatusCode
import io.ktor.http.content.OutgoingContent
import io.ktor.http.headersOf
import kotlinx.coroutines.test.runTest
import kotlinx.io.IOException
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertTrue

class GoogleDriveConnectorTest {
    private val memo = Memo("memo-1", "牛乳を買う", 1_700_000_000_000, EntryPoint.SHARE, "com.example.browser", true)
    private val image = Attachment("a1", "memo-1", "/files/a1.png", "image/png", "a1.png", 3)
    private val pdf = Attachment("a2", "memo-1", "/files/a2.pdf", "application/pdf", "a2.pdf", 3)
    private val delivery = Delivery("delivery-1", "memo-1", "dest", null, DeliveryStatus.PENDING)
    private val config = DestinationConfig.GoogleDrive("Quik")

    private val requests = mutableListOf<HttpRequestData>()
    private val tokens = FakeTokens()

    /** What the fake Drive holds and how it misbehaves. */
    private var folders = mutableListOf<String>()
    private var placedItems = listOf<String>()
    private var failUploadsWith: Pair<HttpStatusCode, String>? = null
    private var networkDown = false
    private var fileSize = 3

    private class FakeTokens : GoogleAccessTokenProvider {
        var token: String? = "access-1"
        val invalidated = mutableListOf<String>()
        var asked = 0

        override suspend fun accessToken(): String? {
            asked++
            return token
        }

        override suspend fun invalidate(token: String) {
            invalidated += token
        }
    }

    private val connector =
        GoogleDriveConnector(
            HttpClient(
                MockEngine { request ->
                    requests += request
                    if (networkDown) throw IOException("network down")
                    val url = request.url.toString()
                    val query = request.url.parameters["q"].orEmpty()
                    when {
                        url.startsWith("https://www.googleapis.com/upload/session/") -> respond("""{"id":"file-big"}""")
                        url.startsWith("https://www.googleapis.com/upload/drive/v3/files") -> {
                            val failure = failUploadsWith
                            when {
                                failure != null -> respond(failure.second, failure.first)
                                request.url.parameters["uploadType"] == "resumable" ->
                                    respond("", headers = headersOf("Location", "https://www.googleapis.com/upload/session/1"))
                                else -> respond("""{"id":"file-${requests.size}"}""")
                            }
                        }
                        request.method == HttpMethod.Post -> {
                            folders += "folder-${folders.size + 1}"
                            respond("""{"id":"${folders.last()}"}""")
                        }
                        "appProperties" in query ->
                            respond(
                                placedItems.joinToString(",", """{"files":[""", "]}") {
                                    """{"id":"x","appProperties":{"quikDelivery":"delivery-1","quikItem":"$it"}}"""
                                },
                            )
                        else -> respond(folders.joinToString(",", """{"files":[""", "]}") { """{"id":"$it"}""" })
                    }
                },
            ),
            { ByteArray(fileSize) { 7 } },
            tokens,
        )

    private fun line(request: HttpRequestData) = "${request.method.value} ${request.url.toString().substringBefore('?')}"

    private fun text(request: HttpRequestData) = (request.body as OutgoingContent.ByteArrayContent).bytes().decodeToString()

    private fun uploads() = requests.filter { "/upload/drive/v3/files" in it.url.toString() }

    @Test
    fun theFirstMemoCreatesTheFolderAndPutsAMarkdownFileInIt() =
        runTest {
            val result = connector.send(delivery, memo, emptyList(), config, Secrets())

            assertIs<SendResult.Success>(result)
            assertEquals(
                listOf(
                    "GET https://www.googleapis.com/drive/v3/files",
                    "POST https://www.googleapis.com/drive/v3/files",
                    "GET https://www.googleapis.com/drive/v3/files",
                    "POST https://www.googleapis.com/upload/drive/v3/files",
                ),
                requests.map(::line),
            )
            assertTrue(requests.all { it.headers["Authorization"] == "Bearer access-1" })
            val search = requests[0].url.parameters["q"]!!
            assertTrue("name = 'Quik'" in search, search)
            assertTrue("mimeType = 'application/vnd.google-apps.folder'" in search, search)
            assertTrue("trashed = false" in search, search)
            val folder = text(requests[1])
            assertTrue("\"name\":\"Quik\"" in folder, folder)
            assertTrue("\"mimeType\":\"application/vnd.google-apps.folder\"" in folder, folder)
            val placed = requests[2].url.parameters["q"]!!
            assertTrue("appProperties has { key='quikDelivery' and value='delivery-1' }" in placed, placed)

            val upload = requests[3]
            assertEquals("multipart", upload.url.parameters["uploadType"])
            assertTrue(
                upload.body.contentType
                    .toString()
                    .startsWith("multipart/related; boundary="),
            )
            val body = text(upload)
            assertTrue("\"name\":\"2023-11-14 牛乳を買う.md\"" in body, body)
            assertTrue("\"parents\":[\"folder-1\"]" in body, body)
            assertTrue("\"quikDelivery\":\"delivery-1\"" in body, body)
            assertTrue("\"quikItem\":\"body\"" in body, body)
            assertTrue("Content-Type: text/markdown" in body, body)
            assertTrue("牛乳を買う\n" in body, body)
            assertTrue("記録元: 共有画面（com.example.browser）" in body, body)
            assertTrue("記録日時: 2023-11-14T22:13:20Z" in body, body)
        }

    @Test
    fun theSecondMemoUsesTheSameFolderWithoutLookingForItAgain() =
        runTest {
            connector.send(delivery, memo, emptyList(), config, Secrets())
            requests.clear()

            connector.send(delivery.copy(id = "delivery-2"), memo.copy(id = "memo-2"), emptyList(), config, Secrets())

            assertEquals(1, folders.size)
            assertEquals(
                listOf("GET https://www.googleapis.com/drive/v3/files", "POST https://www.googleapis.com/upload/drive/v3/files"),
                requests.map(::line),
            )
            assertTrue("\"parents\":[\"folder-1\"]" in text(requests[1]))
        }

    @Test
    fun aFolderThatExistsIsNotCreatedAgain() =
        runTest {
            folders += "folder-old"

            connector.send(delivery, memo, emptyList(), config, Secrets())

            assertEquals(listOf("folder-old"), folders)
            assertTrue("\"parents\":[\"folder-old\"]" in text(uploads().single()))
        }

    @Test
    fun aQuoteInTheFolderNameIsEscapedInTheSearch() =
        runTest {
            connector.send(delivery, memo, emptyList(), DestinationConfig.GoogleDrive("Bob's"), Secrets())

            assertTrue("name = 'Bob\\'s'" in requests[0].url.parameters["q"]!!)
        }

    @Test
    fun anImageOnlyMemoPutsTheImageUnderItsOwnNameAndNoMarkdownFile() =
        runTest {
            val result = connector.send(delivery, memo.copy(body = ""), listOf(image), config, Secrets())

            assertIs<SendResult.Success>(result)
            val body = text(uploads().single())
            assertTrue("\"name\":\"a1.png\"" in body, body)
            assertTrue("\"quikItem\":\"a1\"" in body, body)
            assertTrue("Content-Type: image/png" in body, body)
            assertFalse(".md" in body)
        }

    @Test
    fun aFileOver5MbIsSentInAResumableSession() =
        runTest {
            fileSize = 5 * 1024 * 1024 + 1

            val result = connector.send(delivery, memo.copy(body = ""), listOf(pdf.copy(sizeBytes = fileSize.toLong())), config, Secrets())

            assertIs<SendResult.Success>(result)
            val start = uploads().single()
            assertEquals("resumable", start.url.parameters["uploadType"])
            assertEquals("application/pdf", start.headers["X-Upload-Content-Type"])
            assertEquals(fileSize.toString(), start.headers["X-Upload-Content-Length"])
            assertTrue("\"name\":\"a2.pdf\"" in text(start))
            val put = requests.last()
            assertEquals(HttpMethod.Put, put.method)
            assertEquals("https://www.googleapis.com/upload/session/1", put.url.toString())
            assertEquals(fileSize, (put.body as OutgoingContent.ByteArrayContent).bytes().size)
        }

    @Test
    fun anAttachmentOver25MbFailsWithoutAnyRequest() =
        runTest {
            val result = connector.send(delivery, memo, listOf(pdf.copy(sizeBytes = 25L * 1024 * 1024 + 1)), config, Secrets())

            assertIs<SendResult.Permanent>(result)
            assertTrue("25MB" in result.reason, result.reason)
            assertTrue(requests.isEmpty())
            assertEquals(0, tokens.asked)
        }

    @Test
    fun filesAlreadyPlacedByThisDeliveryAreNotSentAgain() =
        runTest {
            placedItems = listOf("body", "a1")

            val result = connector.send(delivery, memo, listOf(image, pdf), config, Secrets())

            assertIs<SendResult.Success>(result)
            assertTrue("\"name\":\"a2.pdf\"" in text(uploads().single()))
        }

    @Test
    fun withoutAGrantNothingIsSentAndTheSendIsNotRetried() =
        runTest {
            tokens.token = null

            val result = connector.send(delivery, memo, emptyList(), config, Secrets())

            assertIs<SendResult.Permanent>(result)
            assertTrue("許可" in result.reason, result.reason)
            assertTrue(requests.isEmpty())
        }

    @Test
    fun anExpiredTokenIsDroppedAndTheSendIsRetried() =
        runTest {
            failUploadsWith = HttpStatusCode.Unauthorized to "{}"

            val result = connector.send(delivery, memo, emptyList(), config, Secrets())

            assertIs<SendResult.Retryable>(result)
            assertEquals(listOf("access-1"), tokens.invalidated)
        }

    @Test
    fun aRateLimit403IsRetriedButOther403sAreNot() =
        runTest {
            failUploadsWith = HttpStatusCode.Forbidden to """{"error":{"errors":[{"reason":"userRateLimitExceeded"}]}}"""
            assertIs<SendResult.Retryable>(connector.send(delivery, memo, emptyList(), config, Secrets()))

            failUploadsWith = HttpStatusCode.Forbidden to """{"error":{"errors":[{"reason":"storageQuotaExceeded"}]}}"""
            assertIs<SendResult.Permanent>(connector.send(delivery, memo, emptyList(), config, Secrets()))
        }

    @Test
    fun a404ForgetsTheFolderAndIsRetried() =
        runTest {
            failUploadsWith = HttpStatusCode.NotFound to "{}"
            assertIs<SendResult.Retryable>(connector.send(delivery, memo, emptyList(), config, Secrets()))
            failUploadsWith = null
            requests.clear()

            connector.send(delivery, memo, emptyList(), config, Secrets())

            // The folder is looked up again instead of trusting the remembered id.
            assertTrue("mimeType" in requests[0].url.parameters["q"]!!)
        }

    @Test
    fun temporaryFailuresAreRetriedAndOtherClientErrorsAreNot() =
        runTest {
            listOf(HttpStatusCode.TooManyRequests, HttpStatusCode.ServiceUnavailable).forEach { status ->
                failUploadsWith = status to "{}"
                assertIs<SendResult.Retryable>(connector.send(delivery, memo, emptyList(), config, Secrets()), status.toString())
            }
            failUploadsWith = HttpStatusCode.BadRequest to "{}"
            assertIs<SendResult.Permanent>(connector.send(delivery, memo, emptyList(), config, Secrets()))
        }

    @Test
    fun aNetworkFailureIsRetried() =
        runTest {
            networkDown = true

            assertIs<SendResult.Retryable>(connector.send(delivery, memo, emptyList(), config, Secrets()))
        }

    @Test
    fun theConfigReadsBackFromJsonAndHasNoSecret() {
        val text = ConditionCodec.json.encodeToString(DestinationConfig.serializer(), config)

        assertTrue("\"type\":\"googleDrive\"" in text, text)
        assertEquals(config, ConditionCodec.json.decodeFromString(DestinationConfig.serializer(), text))
        assertEquals(emptyList(), config.secretNames())
    }

    @Test
    fun aBlankNameAndABlankFolderNameAreRejected() {
        assertEquals(emptyList(), validateGoogleDrive("画像", "Quikの画像"))
        assertEquals(listOf(GoogleDriveError.BlankName, GoogleDriveError.BlankFolderName), validateGoogleDrive(" ", ""))
    }
}
