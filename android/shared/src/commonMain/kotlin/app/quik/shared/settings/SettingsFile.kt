package app.quik.shared.settings

import app.quik.shared.model.ConditionCodec
import app.quik.shared.model.DestinationConfig
import app.quik.shared.model.SendMode
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray

/** The settings file: rules and destinations as versioned JSON, never secret values (app-settings spec). */
object SettingsFile {
    const val FORMAT_VERSION = 1

    data class DestinationEntry(
        val id: String,
        val name: String,
        val config: DestinationConfig,
    )

    data class RuleEntry(
        val id: String,
        val name: String,
        val enabled: Boolean,
        val priority: Int,
        /** Conditions as stored, so kinds this version does not know survive an export and import. */
        val conditionsJson: String,
        val destinationId: String,
        val sendMode: SendMode,
        val continueEvaluation: Boolean,
    )

    data class Content(
        val destinations: List<DestinationEntry>,
        val rules: List<RuleEntry>,
    )

    sealed interface Parsed {
        data class Ok(
            val content: Content,
        ) : Parsed

        data class UnsupportedVersion(
            val version: Int,
        ) : Parsed

        data class Invalid(
            val reason: String,
        ) : Parsed
    }

    private val json = ConditionCodec.json

    fun encode(content: Content): String =
        buildJsonObject {
            put("formatVersion", FORMAT_VERSION)
            putJsonArray("destinations") {
                content.destinations.forEach { d ->
                    add(
                        buildJsonObject {
                            put("id", d.id)
                            put("name", d.name)
                            put("config", json.encodeToJsonElement(DestinationConfig.serializer(), d.config))
                        },
                    )
                }
            }
            putJsonArray("rules") {
                content.rules.forEach { r ->
                    add(
                        buildJsonObject {
                            put("id", r.id)
                            put("name", r.name)
                            put("enabled", r.enabled)
                            put("priority", r.priority)
                            put("conditions", json.parseToJsonElement(r.conditionsJson))
                            put("destinationId", r.destinationId)
                            put("sendMode", r.sendMode.name)
                            put("continueEvaluation", r.continueEvaluation)
                        },
                    )
                }
            }
        }.toString()

    fun parse(text: String): Parsed {
        val root =
            try {
                json.parseToJsonElement(text) as? JsonObject
            } catch (e: SerializationException) {
                null
            } ?: return Parsed.Invalid("JSONとして読めない")
        val version = root["formatVersion"]?.jsonPrimitive?.content?.toIntOrNull() ?: return Parsed.Invalid("形式の版番号がない")
        if (version != FORMAT_VERSION) return Parsed.UnsupportedVersion(version)
        return try {
            val destinations =
                root.getValue("destinations").jsonArray.map { element ->
                    val o = element.jsonObject
                    DestinationEntry(
                        id = o.getValue("id").jsonPrimitive.content,
                        name = o.getValue("name").jsonPrimitive.content,
                        config = json.decodeFromJsonElement(DestinationConfig.serializer(), o.getValue("config")),
                    )
                }
            val rules =
                root.getValue("rules").jsonArray.map { element ->
                    val o = element.jsonObject
                    RuleEntry(
                        id = o.getValue("id").jsonPrimitive.content,
                        name = o.getValue("name").jsonPrimitive.content,
                        enabled = o.getValue("enabled").jsonPrimitive.boolean,
                        priority = o.getValue("priority").jsonPrimitive.int,
                        conditionsJson = (o.getValue("conditions") as JsonArray).toString(),
                        destinationId = o.getValue("destinationId").jsonPrimitive.content,
                        sendMode = SendMode.valueOf(o.getValue("sendMode").jsonPrimitive.content),
                        continueEvaluation = o.getValue("continueEvaluation").jsonPrimitive.boolean,
                    )
                }
            Parsed.Ok(Content(destinations, rules))
        } catch (e: NoSuchElementException) {
            Parsed.Invalid("必要な項目がない: ${e.message}")
        } catch (e: IllegalArgumentException) {
            Parsed.Invalid("項目の値が正しくない: ${e.message}")
        }
    }
}
