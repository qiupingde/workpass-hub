package com.workpasshub.android.data.worklimit

import android.content.Context
import android.util.AtomicFile
import com.workpasshub.android.data.Bootstrap
import com.workpasshub.android.data.attendance.AttendanceCrypto
import com.workpasshub.android.data.attendance.OutboxCipher
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.*
import java.io.File
import java.security.MessageDigest

val limitJson = Json { ignoreUnknownKeys = true; encodeDefaults = true }

/** Authorization context is part of the identity; a changed employee binding cannot replay old work. */
@Serializable data class LimitIdentity(
    val server: String, val userId: String, val companyId: String, val membershipId: String,
    val personId: String?, val role: String, val permissions: List<String>,
) {
    val scope: String get() = MessageDigest.getInstance("SHA-256")
        .digest(limitJson.encodeToString(copy(permissions = permissions.sorted())).toByteArray(Charsets.UTF_8))
        .joinToString("") { "%02x".format(it) }
    companion object {
        fun from(server: String, boot: Bootstrap): LimitIdentity? {
            val company = boot.company ?: return null
            val membership = boot.membership ?: return null
            return LimitIdentity(server, boot.user.id, company.id, membership.id, membership.personId, membership.role, boot.permissions.sorted())
        }
    }
}

@Serializable data class PendingLimitRequest(
    val identity: LimitIdentity, val endpoint: String, val action: String, val data: JsonObject, val createdAt: Long,
) {
    val requestKey: String get() = requireNotNull(data["idempotencyKey"]).jsonPrimitive.content
    fun validate() {
        val allowed = when(endpoint) {
            "api/hr/work-limits" -> setOf("evaluation.create", "exception.request", "exception.cancel")
            "api/hr/command" -> setOf("time.save", "time.submit", "time.approve")
            "api/hr/time-batches" -> setOf("unit.save", "unit.submit")
            "api/hr/attendance" -> setOf("drafts.create")
            else -> emptySet()
        }
        require(action in allowed && requestKey.length in 8..120)
    }
}

interface LimitJournal {
    fun read(identity: LimitIdentity): PendingLimitRequest?
    fun write(request: PendingLimitRequest)
    fun clear(request: PendingLimitRequest)
}

/** Only a request explicitly sent online is retained. No offline execution, tokens or passwords. */
class EncryptedLimitJournal(
    private val directory: File,
    private val cipher: OutboxCipher = AttendanceCrypto("workpass.work-limits.v1"),
) : LimitJournal {
    constructor(context: Context) : this(File(context.filesDir, "work-limit-requests"))
    // Activities can own separate ViewModels/journal instances. One process-wide monitor protects the whole read/check/write.
    private companion object { val processLock = Any() }
    override fun read(identity: LimitIdentity): PendingLimitRequest? = synchronized(processLock) { readLocked(identity) }
    override fun write(request: PendingLimitRequest) = synchronized(processLock) { writeLocked(request) }
    override fun clear(request: PendingLimitRequest) = synchronized(processLock) { clearLocked(request) }
    private fun file(identity: LimitIdentity) = AtomicFile(File(directory, identity.scope + ".bin"))
    private fun readLocked(identity: LimitIdentity): PendingLimitRequest? {
        val file = file(identity)
        val backup = File(file.baseFile.path + ".bak")
        if (!file.baseFile.exists() && !backup.exists()) return null
        try {
            require(maxOf(file.baseFile.length(), backup.length()) <= 262172)
            val result = limitJson.decodeFromString<PendingLimitRequest>(String(cipher.decrypt("limit:" + identity.scope, file.readFully()), Charsets.UTF_8))
            require(result.identity == identity)
            result.validate()
            return result
        } catch (e: Exception) { throw IllegalStateException("limit_recovery_unreadable", e) }
    }
    private fun writeLocked(request: PendingLimitRequest) {
        request.validate()
        val old = read(request.identity)
        check(old == null || old == request) { "limit_unknown_outcome" }
        val bytes = limitJson.encodeToString(request).toByteArray(Charsets.UTF_8)
        check(bytes.size <= 262144) { "limit_request_too_large" }
        check(directory.mkdirs() || directory.isDirectory) { "limit_recovery_unreadable" }
        val file = file(request.identity)
        val stream = file.startWrite()
        try { stream.write(cipher.encrypt("limit:" + request.identity.scope, bytes)); file.finishWrite(stream) }
        catch (e: Exception) { file.failWrite(stream); throw e }
    }
    private fun clearLocked(request: PendingLimitRequest) {
        check(read(request.identity) == request) { "limit_request_changed" }
        file(request.identity).delete()
    }
}
