package app.quik.shared.model

import kotlinx.serialization.SerializationException
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive

/** Result of reading stored conditions: either the conditions, or why the rule cannot be evaluated. */
data class DecodedConditions(
    val conditions: List<Condition>,
    val invalidReason: String?,
)

/**
 * Stores conditions as a JSON array whose elements carry a `type` discriminator.
 * A rule whose stored conditions hold a kind this version does not know is kept but never evaluated,
 * so an older app reading a newer settings file does not send by a rule it only half understands.
 */
object ConditionCodec {
    val json: Json = Json { classDiscriminator = "type" }

    private val listSerializer = ListSerializer(Condition.serializer())

    fun encode(conditions: List<Condition>): String = json.encodeToString(listSerializer, conditions)

    fun decode(text: String): DecodedConditions {
        val array =
            try {
                json.parseToJsonElement(text) as? JsonArray
            } catch (e: SerializationException) {
                null
            } ?: return invalid("条件を読み込めない")

        val conditions = mutableListOf<Condition>()
        for (element in array) {
            val type = (element as? JsonObject)?.get("type")?.jsonPrimitive?.contentOrNull
            val condition =
                try {
                    json.decodeFromJsonElement(Condition.serializer(), element)
                } catch (e: SerializationException) {
                    return invalid("このアプリが知らない条件の種類: ${type ?: "不明"}")
                } catch (e: IllegalArgumentException) {
                    return invalid("このアプリが知らない条件の種類: ${type ?: "不明"}")
                }
            conditions += condition
        }
        return DecodedConditions(conditions, invalidReason = null)
    }

    private fun invalid(reason: String) = DecodedConditions(emptyList(), reason)
}
