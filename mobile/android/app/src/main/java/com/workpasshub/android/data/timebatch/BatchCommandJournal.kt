package com.workpasshub.android.data.timebatch

import android.content.Context
import android.util.AtomicFile
import com.workpasshub.android.data.attendance.AttendanceCrypto
import com.workpasshub.android.data.attendance.OutboxCipher
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.File
import java.security.MessageDigest

@Serializable data class BatchIdentity(val server: String, val userId: String, val companyId: String) {
    val scope get() = MessageDigest.getInstance("SHA-256").digest(listOf(server,userId,companyId).joinToString("\u0000").toByteArray()).joinToString("") { "%02x".format(it) }
}
@Serializable data class PendingBatchCommand(val identity: BatchIdentity, val action: String, val data: JsonObject, val createdAt: Long) {
    val requestKey get() = requireNotNull(data["idempotencyKey"]).jsonPrimitive.content
}
interface BatchJournal { fun read(identity: BatchIdentity): PendingBatchCommand?; fun write(value: PendingBatchCommand); fun clear(value: PendingBatchCommand) }

/** Holds one unknown online request per identity, never a local copy of server batches or an offline executor. */
class EncryptedBatchJournal(private val directory: File, private val cipher: OutboxCipher = AttendanceCrypto("workpass.time-batches.v1")) : BatchJournal {
    constructor(context: Context):this(File(context.filesDir,"time-batch-requests"))
    private fun file(identity:BatchIdentity) = AtomicFile(File(directory, identity.scope+".bin"))
    @Synchronized override fun read(identity:BatchIdentity):PendingBatchCommand? {
        val file=file(identity)
        if(!file.baseFile.exists() && !File(file.baseFile.path+".bak").exists()) return null
        try {
            require(maxOf(file.baseFile.length(),File(file.baseFile.path+".bak").length())<=262172)
            val decoded=batchJson.decodeFromString<PendingBatchCommand>(String(cipher.decrypt("time-batch:"+identity.scope,file.readFully()),Charsets.UTF_8))
            check(decoded.identity==identity)
            return decoded
        } catch(e:Exception) { throw IllegalStateException("batch_recovery_unreadable",e) }
    }
    @Synchronized override fun write(value:PendingBatchCommand) {
        val old=read(value.identity)
        check(old==null || old==value) { "batch_unknown_outcome" }
        check(value.requestKey.length in 8..120)
        val bytes=batchJson.encodeToString(value).toByteArray(Charsets.UTF_8)
        check(bytes.size<=262144) { "batch_request_too_large" }
        check(directory.mkdirs() || directory.isDirectory){"batch_recovery_unreadable"}
        val file=file(value.identity);val output=file.startWrite()
        try { output.write(cipher.encrypt("time-batch:"+value.identity.scope,bytes));file.finishWrite(output) }
        catch(e:Exception) { file.failWrite(output);throw e }
    }
    @Synchronized override fun clear(value:PendingBatchCommand) {
        check(read(value.identity)==value) { "batch_request_changed" }
        file(value.identity).delete()
    }
}
