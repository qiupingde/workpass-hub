package com.workpasshub.android.data.payroll

import android.content.Context
import android.util.AtomicFile
import com.workpasshub.android.data.attendance.AttendanceCrypto
import com.workpasshub.android.data.attendance.OutboxCipher
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.*
import java.io.File

/** Deliberate read acknowledgement only: no financial values, sources, accounts or credentials. */
@Serializable data class PendingAdjustmentAcknowledgement(
    val identity: PayrollSessionIdentity, val caseId: String, val publicationId: String,
    val publicationVersion: Int, val contentVersion: String, val requestKey: String, val createdAt: Long,
) {
    fun validate() {
        require(identity.companyId.isNotBlank() && !identity.personId.isNullOrBlank() && caseId.isNotBlank() && publicationId.isNotBlank() && publicationVersion > 0 && contentVersion.length in 1..256 && requestKey.length in 8..120 && createdAt > 0) { "invalid_request" }
    }
    fun payload(): JsonObject = buildJsonObject {
        put("id", publicationId); put("version", publicationVersion); put("caseId", caseId)
        put("contentVersion", contentVersion); put("idempotencyKey", requestKey)
    }
}
interface AdjustmentJournal {
    fun read(identity: PayrollSessionIdentity): PendingAdjustmentAcknowledgement?
    fun write(request: PendingAdjustmentAcknowledgement)
    fun clear(request: PendingAdjustmentAcknowledgement)
}
class EncryptedAdjustmentJournal(
    private val directory: File,
    private val cipher: OutboxCipher = AttendanceCrypto("workpass.payroll-adjustment-ack.v1"),
) : AdjustmentJournal {
    constructor(context: Context) : this(File(context.filesDir, "payroll-adjustment-acknowledgements"))
    private companion object { val processLock = Any() }
    override fun read(identity: PayrollSessionIdentity): PendingAdjustmentAcknowledgement? = synchronized(processLock) { readLocked(identity) }
    override fun write(request: PendingAdjustmentAcknowledgement) = synchronized(processLock) {
        request.validate()
        val old = readLocked(request.identity)
        check(old == null || old == request) { "payroll_unknown_outcome" }
        val bytes = payrollJson.encodeToString(request).toByteArray(Charsets.UTF_8)
        check(bytes.size <= 16384) { "payroll_recovery_unreadable" }
        check(directory.mkdirs() || directory.isDirectory) { "payroll_recovery_unreadable" }
        val target = file(request.identity); val stream = target.startWrite()
        try { stream.write(cipher.encrypt("adjustment-ack:" + request.identity.scope, bytes)); target.finishWrite(stream) }
        catch (e: Exception) { target.failWrite(stream); throw e }
    }
    override fun clear(request: PendingAdjustmentAcknowledgement) = synchronized(processLock) {
        check(readLocked(request.identity) == request) { "payroll_request_changed" }
        file(request.identity).delete()
    }
    private fun file(identity: PayrollSessionIdentity) = AtomicFile(File(directory, identity.scope + ".bin"))
    private fun readLocked(identity: PayrollSessionIdentity): PendingAdjustmentAcknowledgement? {
        val target = file(identity); val backup = File(target.baseFile.path + ".bak")
        if (!target.baseFile.exists() && !backup.exists()) return null
        try {
            require(maxOf(target.baseFile.length(), backup.length()) <= 16412)
            val value = payrollJson.decodeFromString<PendingAdjustmentAcknowledgement>(String(cipher.decrypt("adjustment-ack:" + identity.scope, target.readFully()), Charsets.UTF_8))
            require(value.identity == identity); value.validate(); return value
        } catch (e: Exception) { throw IllegalStateException("payroll_recovery_unreadable", e) }
    }
}
