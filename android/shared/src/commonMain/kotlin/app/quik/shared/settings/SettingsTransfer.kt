package app.quik.shared.settings

import app.quik.shared.db.DestinationEntity
import app.quik.shared.db.QuikDatabase
import app.quik.shared.db.RuleEntity
import app.quik.shared.db.inTransaction
import app.quik.shared.db.toModel
import app.quik.shared.model.ConditionCodec
import app.quik.shared.model.DestinationConfig
import app.quik.shared.model.SendMode
import app.quik.shared.notion.NOTION_TOKEN
import app.quik.shared.todoist.TODOIST_API_TOKEN

/** Moves rules and destinations between the database and a settings file (app-settings spec). */
class SettingsTransfer(
    private val db: QuikDatabase,
) {
    suspend fun export(): String {
        val destinations =
            db.destinationDao().all().map { entity ->
                val d = entity.toModel()
                SettingsFile.DestinationEntry(d.id, d.name, d.config)
            }
        val rules =
            db.ruleDao().all().map { r ->
                SettingsFile.RuleEntry(
                    id = r.id,
                    name = r.name,
                    enabled = r.enabled,
                    priority = r.priority,
                    conditionsJson = r.conditionsJson,
                    destinationId = r.destinationId,
                    sendMode = SendMode.valueOf(r.sendMode),
                    continueEvaluation = r.continueEvaluation,
                )
            }
        return SettingsFile.encode(SettingsFile.Content(destinations, rules))
    }

    /**
     * Replaces every rule and destination in one transaction. Secrets are not in the file, so a destination
     * that names headers is marked as needing input; its sends fail until the user enters the values.
     */
    suspend fun replaceWith(content: SettingsFile.Content) {
        db.inTransaction {
            db.ruleDao().deleteAll()
            db.destinationDao().deleteAll()
            db.destinationDao().insertAll(
                content.destinations.map { d ->
                    DestinationEntity(
                        id = d.id,
                        name = d.name,
                        configJson = ConditionCodec.json.encodeToString(DestinationConfig.serializer(), d.config),
                        secretsCipher = null,
                        needsSecretInput = d.config.secretNames().isNotEmpty(),
                    )
                },
            )
            db.ruleDao().insertAll(
                content.rules.map { r ->
                    RuleEntity(
                        r.id,
                        r.name,
                        r.enabled,
                        r.priority,
                        r.conditionsJson,
                        r.destinationId,
                        r.sendMode.name,
                        r.continueEvaluation,
                    )
                },
            )
        }
    }
}

/** Names of the secret values a destination config needs. */
fun DestinationConfig.secretNames(): List<String> =
    when (this) {
        is DestinationConfig.Webhook -> headerNames
        is DestinationConfig.Todoist -> listOf(TODOIST_API_TOKEN)
        is DestinationConfig.Notion -> listOf(NOTION_TOKEN)
        // The Google grant lives with the Google account on the device; the destination itself holds no secret.
        is DestinationConfig.GoogleDrive -> emptyList()
        is DestinationConfig.LocalMedia -> emptyList()
    }
