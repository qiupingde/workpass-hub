package com.workpasshub.android.data.entitlement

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

@Serializable data class EntitlementIdentity(
    val server: String, val userId: String, val companyId: String, val membershipId: String,
    val personId: String?, val role: String, val permissions: List<String>,
) {
    val scope: String get() = sha256(entitlementJson.encodeToString(copy(permissions = permissions.sorted())))
    /** Stable key of the acting subject for the unknown-outcome journal. Role and permissions are excluded:
     * a role edit or permission deploy must not hide an earlier request whose outcome is still unknown,
     * or a new idempotency key could commit the same action twice. The server rechecks authority on retry. */
    val journalScope: String get() = sha256(entitlementJson.encodeToString(listOf(server, userId, companyId, membershipId, personId.orEmpty())))
    fun sameJournalSubject(other: EntitlementIdentity?) = other != null && other.journalScope == journalScope
    companion object {
        private fun sha256(value: String) = MessageDigest.getInstance("SHA-256").digest(value.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }
        fun from(server: String, boot: Bootstrap): EntitlementIdentity? {
            val company = boot.company ?: return null; val member = boot.membership ?: return null
            return EntitlementIdentity(server, boot.user.id, company.id, member.id, member.personId, member.role, boot.permissions.sorted())
        }
    }
}
@Serializable data class PendingEntitlementRequest(
    val identity: EntitlementIdentity, val endpoint: String, val action: String, val data: JsonObject, val createdAt: Long,
    val leaveFormat: String? = null,
) {
    val requestKey: String get() = requireNotNull(data["idempotencyKey"]).jsonPrimitive.content
    fun validate() {
        val allowed = when (endpoint) {
            "api/hr/leave-entitlements" -> setOf("accrual.apply", "revocation.request", "revocation.cancel", "revocation.review")
            "api/hr/mobile/leave" -> setOf("submit")
            else -> emptySet()
        }
        require(action in allowed && requestKey.length in 8..120 && identity.companyId.isNotBlank()) { "invalid_request" }
        require(leaveFormat == null || (leaveFormat == "roster-v2" && ((endpoint == "api/hr/mobile/leave" && action == "submit") || (endpoint == "api/hr/leave-entitlements" && action in setOf("accrual.apply", "revocation.request", "revocation.cancel", "revocation.review"))))) { "invalid_request" }
    }
}
interface EntitlementJournal {
    fun read(identity: EntitlementIdentity): PendingEntitlementRequest?
    fun write(request: PendingEntitlementRequest)
    fun clear(request: PendingEntitlementRequest)
}
/** Explicit online intents only. No offline approval, credentials, or image payloads. */
class EncryptedEntitlementJournal(
    private val directory: File,
    private val cipher: OutboxCipher = AttendanceCrypto("workpass.entitlements.v1"),
) : EntitlementJournal {
    constructor(context: Context) : this(File(context.filesDir, "entitlement-requests"))
    private companion object { val processLock = Any() }
    override fun read(identity: EntitlementIdentity): PendingEntitlementRequest? = synchronized(processLock) { readLocked(identity) }
    override fun write(request: PendingEntitlementRequest) = synchronized(processLock) {
        request.validate()
        val old = readLocked(request.identity)
        check(old == null || old == request) { "entitlement_unknown_outcome" }
        val bytes = entitlementJson.encodeToString(request).toByteArray(Charsets.UTF_8)
        check(bytes.size <= 262144) { "entitlement_request_too_large" }
        check(directory.mkdirs() || directory.isDirectory) { "entitlement_recovery_unreadable" }
        val file = file(request.identity.journalScope); val stream = file.startWrite()
        try { stream.write(cipher.encrypt("entitlement:" + request.identity.journalScope, bytes)); file.finishWrite(stream) }
        catch (e: Exception) { file.failWrite(stream); throw e }
    }
    override fun clear(request: PendingEntitlementRequest) = synchronized(processLock) {
        check(readLocked(request.identity) == request) { "entitlement_request_changed" }
        file(request.identity.journalScope).delete(); file(request.identity.scope).delete()
    }
    private fun file(key: String) = AtomicFile(File(directory, "$key.bin"))
    /** Reads the stable subject key, then the pre-upgrade file keyed by the full identity scope. */
    private fun readLocked(identity: EntitlementIdentity): PendingEntitlementRequest? =
        readKey(identity, identity.journalScope) ?: readKey(identity, identity.scope)
    private fun readKey(identity: EntitlementIdentity, key: String): PendingEntitlementRequest? {
        val target = file(key); val backup = File(target.baseFile.path + ".bak")
        if (!target.baseFile.exists() && !backup.exists()) return null
        try {
            require(maxOf(target.baseFile.length(), backup.length()) <= 262172)
            val item = entitlementJson.decodeFromString<PendingEntitlementRequest>(String(cipher.decrypt("entitlement:$key", target.readFully()), Charsets.UTF_8))
            require(item.identity.sameJournalSubject(identity)); item.validate(); return item
        } catch (e: Exception) { throw IllegalStateException("entitlement_recovery_unreadable", e) }
    }
}
