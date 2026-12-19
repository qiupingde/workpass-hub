package com.workpasshub.android

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.workpasshub.android.data.attendance.AttendanceCrypto
import com.workpasshub.android.data.timebatch.*
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.util.UUID

@RunWith(AndroidJUnit4::class)
class BatchJournalPersistenceTest {
    private fun folder()=File(InstrumentationRegistry.getInstrumentation().targetContext.cacheDir,"batch-journal-test-${UUID.randomUUID()}").apply{mkdirs()}
    private val identity=BatchIdentity("https://batch-test.invalid/","test-actor","test-company")
    private fun pending(id:BatchIdentity=identity)=PendingBatchCommand(id,"unit.save",buildJsonObject{put("id","sample-batch");put("version",8);put("unitId","sample-unit");put("unitRevision",2);put("expectedInputHash","original-input-hash");put("idempotencyKey","batch-qa-stable-key");put("remark","private-test-description")},1234567)
    private fun cipher()=AttendanceCrypto("workpass.batch-journal.qa.v1")
    @Test fun realKeystoreAtomicFileReopensOriginalRequestWithoutPlaintext(){
        val directory=folder()
        try{
            EncryptedBatchJournal(directory,cipher()).write(pending())
            val content=directory.listFiles()!!.single().readBytes().toString(Charsets.ISO_8859_1)
            assertFalse(content.contains("private-test-description"));assertFalse(content.contains("batch-qa-stable-key"));assertFalse(content.contains(identity.userId))
            val reopened=EncryptedBatchJournal(directory,cipher());assertEquals(pending(),reopened.read(identity));reopened.write(pending())
            assertTrue(runCatching{reopened.write(pending().copy(createdAt=555))}.isFailure)
            reopened.clear(pending());assertNull(reopened.read(identity))
        }finally{directory.deleteRecursively()}
    }
    @Test fun identityScopesCannotReadAnotherAccountsRequestOrReuseCiphertext(){
        val directory=folder()
        try{
            val store=EncryptedBatchJournal(directory,cipher());store.write(pending())
            val other=identity.copy(userId="other-actor")
            assertNull(store.read(other));assertNull(store.read(identity.copy(companyId="other-company")));assertNull(store.read(identity.copy(server="https://other.invalid/")))
            File(directory,identity.scope+".bin").copyTo(File(directory,other.scope+".bin"))
            assertTrue(runCatching{store.read(other)}.isFailure);assertEquals(pending(),store.read(identity))
        }finally{directory.deleteRecursively()}
    }
    @Test fun corruptedRequestIsNotSilentlyDeletedOrReplaced(){
        val directory=folder()
        try{
            val store=EncryptedBatchJournal(directory,cipher());store.write(pending());val file=File(directory,identity.scope+".bin")
            val bytes=file.readBytes();bytes[bytes.lastIndex]=(bytes.last().toInt() xor 1).toByte();file.writeBytes(bytes)
            assertTrue(runCatching{store.read(identity)}.isFailure);assertTrue(file.exists())
            assertTrue(runCatching{store.write(pending())}.isFailure);assertArrayEquals(bytes,file.readBytes())
        }finally{directory.deleteRecursively()}
    }
}
