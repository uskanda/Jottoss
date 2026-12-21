package app.quik.shared.llm

import app.quik.shared.model.ContentKind
import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.client.request.HttpRequestData
import io.ktor.http.Headers
import io.ktor.http.HttpMethod
import io.ktor.http.HttpStatusCode
import io.ktor.http.content.OutgoingContent
import io.ktor.http.headersOf
import kotlinx.coroutines.test.runTest
import kotlinx.io.IOException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertTrue

class ClaudeRuleJudgeTest {
    private val requests = mutableListOf<HttpRequestData>()
    private var settings = LlmSettings(enabled = true, model = "claude-haiku-5-5", apiKey = "test-key-value")

    private val memo = JudgeMemo("読みたい本: 沈黙の春 https://example.com/book", setOf(ContentKind.TEXT, ContentKind.URL, ContentKind.IMAGE))
    private val candidates =
        listOf(
            JudgeCandidate("rule-uuid-books", listOf("読みたい本や記事の話題")),
            JudgeCandidate("rule-uuid-food", listOf("料理の話題", "店の名前を含む")),
        )

    private fun judge(
        status: HttpStatusCode = HttpStatusCode.OK,
        body: String = answer("""{"matched":["r1"]}"""),
        headers: Headers = headersOf("Content-Type", "application/json"),
        fail: Boolean = false,
    ) = ClaudeRuleJudge(
        HttpClient(
            MockEngine { request ->
                requests += request
                if (fail) throw IOException("network down")
                respond(body, status, headers)
            },
        ),
        settings = { settings },
    )

    /** A Messages API response whose text block holds [text]; a thinking block comes first, as with adaptive thinking. */
    private fun answer(
        text: String,
        stopReason: String = "end_turn",
    ): String {
        val quoted = Json.encodeToString(kotlinx.serialization.serializer<String>(), text)
        return """
            {"id":"msg_1","type":"message","role":"assistant","model":"claude-haiku-5-5",
             "content":[{"type":"thinking","thinking":"","signature":"sig"},{"type":"text","text":$quoted}],
             "stop_reason":"$stopReason","usage":{"input_tokens":10,"output_tokens":5}}
            """.trimIndent()
    }

    private fun sentBody(): JsonObject {
        val bytes = (requests.single().body as OutgoingContent.ByteArrayContent).bytes()
        return Json.parseToJsonElement(bytes.decodeToString()).jsonObject
    }

    @Test
    fun postsToTheMessagesApiWithTheKeyAndVersion() =
        runTest {
            judge().judge(memo, candidates)

            val request = requests.single()
            assertEquals(HttpMethod.Post, request.method)
            assertEquals("https://api.anthropic.com/v1/messages", request.url.toString())
            assertEquals("test-key-value", request.headers["x-api-key"])
            assertEquals("2026-10-21", request.headers["anthropic-version"])
            assertEquals("application/json", request.body.contentType?.toString())
        }

    @Test
    fun requestNamesTheModelAndLimitsTheAnswerToCandidateNumbers() =
        runTest {
            settings = settings.copy(model = "claude-sonnet-5-5")

            judge().judge(memo, candidates)

            val body = sentBody()
            assertEquals("claude-sonnet-5-5", body.getValue("model").jsonPrimitive.content)
            assertEquals(
                2048,
                body
                    .getValue("max_tokens")
                    .jsonPrimitive.content
                    .toInt(),
            )
            val config = body.getValue("output_config").jsonObject
            assertEquals("low", config.getValue("effort").jsonPrimitive.content)
            val format = config.getValue("format").jsonObject
            assertEquals("json_schema", format.getValue("type").jsonPrimitive.content)
            val schema = format.getValue("schema").jsonObject
            assertEquals("false", schema.getValue("additionalProperties").jsonPrimitive.content)
            assertEquals(listOf("matched"), schema.getValue("required").jsonArray.map { it.jsonPrimitive.content })
            val items =
                schema
                    .getValue("properties")
                    .jsonObject
                    .getValue("matched")
                    .jsonObject
                    .getValue("items")
                    .jsonObject
            assertEquals(listOf("r1", "r2"), items.getValue("enum").jsonArray.map { it.jsonPrimitive.content })
            // Sampling parameters are rejected by this API version; forced tool use by some of the models.
            assertFalse("temperature" in body)
            assertFalse("tools" in body)
            assertFalse("tool_choice" in body)
        }

    @Test
    fun onlyTheBodyTheKindsAndTheFuzzyTextsAreSent() =
        runTest {
            judge().judge(memo, candidates)

            val body = sentBody()
            val message =
                body
                    .getValue("messages")
                    .jsonArray
                    .single()
                    .jsonObject
            assertEquals("user", message.getValue("role").jsonPrimitive.content)
            val input = Json.parseToJsonElement(message.getValue("content").jsonPrimitive.content).jsonObject
            assertEquals(setOf("conditions", "memo"), input.keys)
            val sentMemo = input.getValue("memo").jsonObject
            assertEquals(setOf("kinds", "body"), sentMemo.keys)
            assertEquals(memo.body, sentMemo.getValue("body").jsonPrimitive.content)
            assertEquals(listOf("TEXT", "URL", "IMAGE"), sentMemo.getValue("kinds").jsonArray.map { it.jsonPrimitive.content })
            val conditions = input.getValue("conditions").jsonArray.map { it.jsonObject }
            assertEquals(listOf("r1", "r2"), conditions.map { it.getValue("id").jsonPrimitive.content })
            assertEquals(
                listOf("料理の話題", "店の名前を含む"),
                conditions[1].getValue("all_of").jsonArray.map { it.jsonPrimitive.content },
            )
            // Rule ids never leave the device: the model only sees per-request numbers.
            assertFalse("rule-uuid" in body.toString())
            assertTrue(
                body
                    .getValue("system")
                    .jsonPrimitive.content
                    .isNotBlank(),
            )
        }

    @Test
    fun matchedNumbersComeBackAsRuleIds() =
        runTest {
            val result = judge(body = answer("""{"matched":["r2","r1"]}""")).judge(memo, candidates)

            assertEquals(JudgeResult.Matched(listOf("rule-uuid-food", "rule-uuid-books")), result)
        }

    @Test
    fun anEmptyListMeansNoRuleMatched() =
        runTest {
            assertEquals(JudgeResult.Matched(emptyList()), judge(body = answer("""{"matched":[]}""")).judge(memo, candidates))
        }

    @Test
    fun aNumberOutsideTheCandidatesDiscardsTheWholeAnswer() =
        runTest {
            val result = judge(body = answer("""{"matched":["r1","r9"]}""")).judge(memo, candidates)

            assertEquals(UnavailableReason.PERMANENT, assertIs<JudgeResult.Unavailable>(result).reason)
        }

    @Test
    fun aRuleIdInTheAnswerIsNotAccepted() =
        runTest {
            val result = judge(body = answer("""{"matched":["rule-uuid-books"]}""")).judge(memo, candidates)

            assertEquals(UnavailableReason.PERMANENT, assertIs<JudgeResult.Unavailable>(result).reason)
        }

    @Test
    fun answersThatDoNotFitTheShapeAreDiscarded() =
        runTest {
            val bodies =
                listOf(
                    answer("すべてのルールに当たります"),
                    answer("""{"matched":"r1"}"""),
                    answer("""{"other":["r1"]}"""),
                    answer("""{"matched":[1]}"""),
                    """{"type":"message","content":[],"stop_reason":"end_turn"}""",
                    "not json",
                )
            for (body in bodies) {
                val result = judge(body = body).judge(memo, candidates)
                assertEquals(UnavailableReason.PERMANENT, assertIs<JudgeResult.Unavailable>(result, body).reason, body)
            }
        }

    @Test
    fun truncatedAndRefusedAnswersAreDiscarded() =
        runTest {
            for (stopReason in listOf("max_tokens", "refusal")) {
                val result = judge(body = answer("""{"matched":["r1"]}""", stopReason)).judge(memo, candidates)
                assertEquals(UnavailableReason.PERMANENT, assertIs<JudgeResult.Unavailable>(result, stopReason).reason, stopReason)
            }
        }

    @Test
    fun aNetworkFailureIsTemporary() =
        runTest {
            val result = judge(fail = true).judge(memo, candidates)

            assertEquals(UnavailableReason.TEMPORARY, assertIs<JudgeResult.Unavailable>(result).reason)
        }

    @Test
    fun rateLimitsAndServerErrorsAreTemporary() =
        runTest {
            val error = """{"type":"error","error":{"type":"overloaded_error","message":"Overloaded"},"request_id":"req_1"}"""
            for (code in listOf(408, 409, 429, 500, 503, 529)) {
                val result = judge(HttpStatusCode.fromValue(code), error).judge(memo, candidates)
                assertEquals(UnavailableReason.TEMPORARY, assertIs<JudgeResult.Unavailable>(result, "HTTP $code").reason, "HTTP $code")
            }
        }

    @Test
    fun theServerCanSayNotToRetry() =
        runTest {
            val error = """{"type":"error","error":{"type":"api_error","message":"Internal error"}}"""
            val headers = headersOf("x-should-retry" to listOf("false"), "Content-Type" to listOf("application/json"))

            val result = judge(HttpStatusCode.InternalServerError, error, headers).judge(memo, candidates)

            assertEquals(UnavailableReason.PERMANENT, assertIs<JudgeResult.Unavailable>(result).reason)
        }

    @Test
    fun aRejectedKeyIsPermanentAndPointsAtTheKey() =
        runTest {
            val error = """{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}"""
            for (status in listOf(HttpStatusCode.Unauthorized, HttpStatusCode.Forbidden)) {
                val result = assertIs<JudgeResult.Unavailable>(judge(status, error).judge(memo, candidates))
                assertEquals(UnavailableReason.PERMANENT, result.reason)
                assertTrue("APIキー" in result.message, result.message)
                assertFalse("test-key-value" in result.message)
            }
        }

    @Test
    fun otherClientErrorsArePermanentAndCarryTheApiMessage() =
        runTest {
            val error = """{"type":"error","error":{"type":"invalid_request_error","message":"model: not found"}}"""

            val result = assertIs<JudgeResult.Unavailable>(judge(HttpStatusCode.BadRequest, error).judge(memo, candidates))

            assertEquals(UnavailableReason.PERMANENT, result.reason)
            assertTrue("400" in result.message, result.message)
            assertTrue("model: not found" in result.message, result.message)
        }

    @Test
    fun nothingIsSentWhileTheLlmIsOffOrHasNoKey() =
        runTest {
            for (off in listOf(settings.copy(enabled = false), settings.copy(apiKey = ""))) {
                settings = off
                val result = judge().judge(memo, candidates)
                assertEquals(UnavailableReason.NOT_CONFIGURED, assertIs<JudgeResult.Unavailable>(result).reason)
            }
            assertTrue(requests.isEmpty())
        }

    @Test
    fun nothingIsSentWithoutCandidates() =
        runTest {
            assertEquals(JudgeResult.Matched(emptyList()), judge().judge(memo, emptyList()))
            assertTrue(requests.isEmpty())
        }
}
