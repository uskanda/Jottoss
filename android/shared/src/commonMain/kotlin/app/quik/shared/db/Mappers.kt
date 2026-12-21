package app.quik.shared.db

import app.quik.shared.model.Attachment
import app.quik.shared.model.ConditionCodec
import app.quik.shared.model.Delivery
import app.quik.shared.model.DeliveryStatus
import app.quik.shared.model.Destination
import app.quik.shared.model.DestinationConfig
import app.quik.shared.model.EntryPoint
import app.quik.shared.model.Memo
import app.quik.shared.model.Rule
import app.quik.shared.model.SendMode

fun MemoEntity.toModel() = Memo(id, body, createdAt, EntryPoint.valueOf(entryPoint), sourceApp, evaluated, archivedAt, updatedAt)

fun Memo.toEntity() =
    MemoEntity(id, body, createdAtEpochMillis, entryPoint.name, sourceApp, evaluated, archivedAtEpochMillis, updatedAtEpochMillis)

fun AttachmentEntity.toModel() = Attachment(id, memoId, path, mimeType, fileName, sizeBytes, remote)

fun Attachment.toEntity() = AttachmentEntity(id, memoId, path, mimeType, fileName, sizeBytes, remote)

fun DeliveryEntity.toModel() = Delivery(id, memoId, destinationId, ruleId, DeliveryStatus.valueOf(status), attempts, lastError, sentAt)

fun Delivery.toEntity() = DeliveryEntity(id, memoId, destinationId, ruleId, status.name, attempts, lastError, sentAtEpochMillis)

fun RuleEntity.toModel(): Rule {
    val decoded = ConditionCodec.decode(conditionsJson)
    return Rule(
        id = id,
        name = name,
        enabled = enabled,
        priority = priority,
        conditions = decoded.conditions,
        destinationId = destinationId,
        sendMode = SendMode.valueOf(sendMode),
        continueEvaluation = continueEvaluation,
        invalidReason = decoded.invalidReason,
    )
}

fun Rule.toEntity() =
    RuleEntity(
        id = id,
        name = name,
        enabled = enabled,
        priority = priority,
        conditionsJson = ConditionCodec.encode(conditions),
        destinationId = destinationId,
        sendMode = sendMode.name,
        continueEvaluation = continueEvaluation,
    )

fun DestinationEntity.toModel() =
    Destination(
        id = id,
        name = name,
        config = ConditionCodec.json.decodeFromString(DestinationConfig.serializer(), configJson),
        needsSecretInput = needsSecretInput,
    )

fun Destination.toEntity(secretsCipher: ByteArray?) =
    DestinationEntity(
        id = id,
        name = name,
        configJson = ConditionCodec.json.encodeToString(DestinationConfig.serializer(), config),
        secretsCipher = secretsCipher,
        needsSecretInput = needsSecretInput,
    )
