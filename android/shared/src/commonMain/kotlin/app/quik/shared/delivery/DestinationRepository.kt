package app.quik.shared.delivery

import app.quik.shared.db.QuikDatabase
import app.quik.shared.db.toEntity
import app.quik.shared.db.toModel
import app.quik.shared.model.Destination
import app.quik.shared.model.Secrets
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.Json

/** Encrypts secrets with a key that never leaves the device (Android Keystore on Android). */
interface SecretCipher {
    fun encrypt(plain: ByteArray): ByteArray

    fun decrypt(data: ByteArray): ByteArray
}

/** Destinations with their secrets kept encrypted at rest (app-settings spec, "認証情報の暗号化"). */
class DestinationRepository(
    private val db: QuikDatabase,
    private val cipher: SecretCipher,
) {
    private val mapSerializer = MapSerializer(String.serializer(), String.serializer())

    fun observeAll(): Flow<List<Destination>> = db.destinationDao().observeAll().map { list -> list.map { it.toModel() } }

    suspend fun all(): List<Destination> = db.destinationDao().all().map { it.toModel() }

    suspend fun get(id: String): Destination? = db.destinationDao().get(id)?.toModel()

    suspend fun save(
        destination: Destination,
        secrets: Secrets,
    ) {
        val cipherText =
            secrets.values
                .takeIf { it.isNotEmpty() }
                ?.let { cipher.encrypt(Json.encodeToString(mapSerializer, it).encodeToByteArray()) }
        db.destinationDao().upsert(destination.toEntity(cipherText))
    }

    /** The decrypted secrets; null when they cannot be decrypted, for example after the device key was lost. */
    suspend fun secrets(id: String): Secrets? {
        val entity = db.destinationDao().get(id) ?: return null
        val data = entity.secretsCipher ?: return Secrets()
        return runCatching { Secrets(Json.decodeFromString(mapSerializer, cipher.decrypt(data).decodeToString())) }.getOrNull()
    }

    suspend fun delete(id: String) = db.destinationDao().delete(id)
}
