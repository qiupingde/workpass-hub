package com.workpasshub.android.data.payroll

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

@Serializable data class PayrollSessionIdentity(
    val server: String, val userId: String, val companyId: String, val membershipId: String,
    val personId: String?, val role: String, val permissions: List<String>,
    val canReadPayroll: Boolean = false, val canReadOwnPayroll: Boolean = false,
) {
    val scope: String get() = MessageDigest.getInstance("SHA-256").digest(payrollJson.encodeToString(copy(permissions = permissions.sorted())).toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }
    companion object {
        fun from(server: String, boot: Bootstrap): PayrollSessionIdentity? {
            val company = boot.company ?: return null; val member = boot.membership ?: return null
            return PayrollSessionIdentity(server, boot.user.id, company.id, member.id, member.personId, member.role, boot.permissions.sorted(), boot.capabilities.canReadPayroll, boot.capabilities.canReadOwnPayroll)
        }
    }
}

/** Minimal acknowledgement intent. Contains no amount, account number, image, or credential. */
@Serializable data class PendingPayrollAcknowledgement(
    val identity: PayrollSessionIdentity, val payrollId: String, val publicationId: String,
    val publicationVersion: Int, val requestKey: String, val createdAt: Long,
) {
    fun validate() {
        require(identity.companyId.isNotBlank() && !identity.personId.isNullOrBlank() && payrollId.isNotBlank() && publicationId.isNotBlank() && publicationVersion > 0 && requestKey.length in 8..120 && createdAt > 0) { "invalid_request" }
    }
    fun payload(): JsonObject = buildJsonObject {
        put("publicationId", publicationId); put("publicationVersion", publicationVersion)
        put("acknowledgedRead", true); put("idempotencyKey", requestKey)
    }
}
interface PayrollJournal {
    fun read(identity: PayrollSessionIdentity): PendingPayrollAcknowledgement?
    fun write(request: PendingPayrollAcknowledgement)
    fun clear(request: PendingPayrollAcknowledgement)
}

class EncryptedPayrollJournal(
    private val directory: File,
    private val cipher: OutboxCipher = AttendanceCrypto("workpass.payroll-ack.v1"),
) : PayrollJournal {
    constructor(context: Context) : this(File(context.filesDir, "payroll-acknowledgements"))
    private companion object { val processLock = Any() }
    override fun read(identity: PayrollSessionIdentity): PendingPayrollAcknowledgement? = synchronized(processLock) { readLocked(identity) }
    override fun write(request: PendingPayrollAcknowledgement) = synchronized(processLock) {
        request.validate()
        val old = readLocked(request.identity)
        check(old == null || old == request) { "payroll_unknown_outcome" }
        val bytes = payrollJson.encodeToString(request).toByteArray(Charsets.UTF_8)
        check(bytes.size <= 16384) { "payroll_recovery_unreadable" }
        check(directory.mkdirs() || directory.isDirectory) { "payroll_recovery_unreadable" }
        val target = file(request.identity); val stream = target.startWrite()
        try { stream.write(cipher.encrypt("payroll-ack:" + request.identity.scope, bytes)); target.finishWrite(stream) }
        catch (e: Exception) { target.failWrite(stream); throw e }
    }
    override fun clear(request: PendingPayrollAcknowledgement) = synchronized(processLock) {
        check(readLocked(request.identity) == request) { "payroll_request_changed" }
        file(request.identity).delete()
    }
    private fun file(identity: PayrollSessionIdentity) = AtomicFile(File(directory, identity.scope + ".bin"))
    private fun readLocked(identity: PayrollSessionIdentity): PendingPayrollAcknowledgement? {
        val target = file(identity); val backup = File(target.baseFile.path + ".bak")
        if (!target.baseFile.exists() && !backup.exists()) return null
        try {
            require(maxOf(target.baseFile.length(), backup.length()) <= 16412)
            val value = payrollJson.decodeFromString<PendingPayrollAcknowledgement>(String(cipher.decrypt("payroll-ack:" + identity.scope, target.readFully()), Charsets.UTF_8))
            require(value.identity == identity); value.validate(); return value
        } catch (e: Exception) { throw IllegalStateException("payroll_recovery_unreadable", e) }
    }
}
