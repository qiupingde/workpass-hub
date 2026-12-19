package com.workpasshub.android.data.attendance

import com.workpasshub.android.sync.AttendanceIdentity
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.*
import java.security.MessageDigest

@Serializable enum class OutboxState { PENDING, SENDING, RECEIVED, AUTH_REQUIRED, BLOCKED }
@Serializable data class OutboxEnvelope(
    val identity: AttendanceIdentity, val clientEventId: String, val clientSessionId: String,
    val capturedAt: Long, val payload: JsonObject, val transportMode: String = "offline",
)
data class OutboxRecord(
    val sequence: Long, val envelope: OutboxEnvelope, val state: OutboxState,
    val attempts: Int, val errorCode: String?, val receipt: JsonObject?,
)

/** Transport states never imply accepted attendance, valid location or approved payable time. */
enum class OutboxFailure { RETRY, AUTH_REQUIRED, BLOCKED }
fun classifyOutboxFailure(status: Int): OutboxFailure = when {
    status == 401 -> OutboxFailure.AUTH_REQUIRED
    status == 0 || status == 408 || status == 429 || status in 500..599 -> OutboxFailure.RETRY
    else -> OutboxFailure.BLOCKED
}
internal fun payloadHash(value: ByteArray): String = MessageDigest.getInstance("SHA-256").digest(value).joinToString("") { "%02x".format(it) }
internal fun validateOutboxEnvelope(value: OutboxEnvelope) {
    require(value.transportMode in listOf("live", "offline"))
    require(value.clientEventId.length in 8..120 && value.clientSessionId.length in 8..120 && value.capturedAt > 0) { "attendance_invalid_event" }
    val forbidden = setOf("imagebase64", "faceimage", "facesession", "facesessionid", "embedding", "cookie", "password", "token", "faceverified", "matched")
    fun inspect(item: JsonElement) {
        when (item) {
            is JsonObject -> item.forEach { (key, child) -> require(key.lowercase() !in forbidden) { "attendance_offline_face_forbidden" }; inspect(child) }
            is JsonArray -> item.forEach(::inspect)
            else -> Unit
        }
    }
    inspect(value.payload)
    require(value.payload.toString().toByteArray().size <= 128 * 1024) { "attendance_event_too_large" }
}
