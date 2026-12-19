package com.workpasshub.android

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.workpasshub.android.data.attendance.AttendanceCrypto
import com.workpasshub.android.data.worklimit.*
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.util.UUID

@RunWith(AndroidJUnit4::class)
class WorkLimitJournalTest {
    private fun directory()=File(InstrumentationRegistry.getInstrumentation().targetContext.cacheDir,"limit-journal-qa-${UUID.randomUUID()}").apply{mkdirs()}
    private val identity=LimitIdentity("https://limit-qa.invalid/","qa-actor","qa-company","qa-membership","qa-person","foreman",listOf("time.read","time.write"))
    private fun request()=PendingLimitRequest(identity,"api/hr/work-limits","exception.request",buildJsonObject{put("evaluationId","qa-evaluation");put("reason","private-qa-reason");put("idempotencyKey","limit-qa-fixed-key")},123)
    private fun cipher()=AttendanceCrypto("workpass.limit-journal.qa.v1")
    @Test fun realKeystoreReopensOnlyTheOriginalImmutableRequest() {
        val dir=directory()
        try {
            EncryptedLimitJournal(dir,cipher()).write(request())
            val raw=dir.listFiles()!!.single().readBytes().toString(Charsets.ISO_8859_1)
            assertFalse(raw.contains("private-qa-reason"));assertFalse(raw.contains("limit-qa-fixed-key"));assertFalse(raw.contains(identity.userId))
            val reopened=EncryptedLimitJournal(dir,cipher());assertEquals(request(),reopened.read(identity));reopened.write(request())
            assertTrue(runCatching{reopened.write(request().copy(createdAt=999))}.isFailure)
            reopened.clear(request());assertNull(reopened.read(identity))
        } finally {dir.deleteRecursively()}
    }
    @Test fun RebindingAccountCompanyAndRoleCannotReadOrReplayCiphertext() {
        val dir=directory()
        try {
            val store=EncryptedLimitJournal(dir,cipher());store.write(request())
            val alternatives=listOf(identity.copy(userId="other"),identity.copy(companyId="other"),identity.copy(personId="rebound"),identity.copy(membershipId="replacement"),identity.copy(role="employee"),identity.copy(permissions=listOf("time.read")))
            alternatives.forEach{assertNull(store.read(it))}
            val rebound=alternatives[2];File(dir,identity.scope+".bin").copyTo(File(dir,rebound.scope+".bin"))
            assertTrue(runCatching{store.read(rebound)}.isFailure);assertEquals(request(),store.read(identity))
        } finally {dir.deleteRecursively()}
    }
    @Test fun CorruptionCannotBecomeANewRequestOrSilentSuccess() {
        val dir=directory()
        try {
            val store=EncryptedLimitJournal(dir,cipher());store.write(request());val file=File(dir,identity.scope+".bin")
            val bytes=file.readBytes();bytes[bytes.lastIndex]=(bytes.last().toInt() xor 1).toByte();file.writeBytes(bytes)
            assertTrue(runCatching{store.read(identity)}.isFailure);assertTrue(runCatching{store.write(request())}.isFailure);assertArrayEquals(bytes,file.readBytes())
        } finally {dir.deleteRecursively()}
    }
    @Test fun separateJournalInstancesCannotReplaceEachOthersInFlightRequest() {
        val pool=java.util.concurrent.Executors.newFixedThreadPool(2)
        try { repeat(12) {
            val dir=directory()
            try {
                val first=EncryptedLimitJournal(dir,cipher());val second=EncryptedLimitJournal(dir,cipher())
                val a=request();val b=a.copy(data=JsonObject(a.data+("idempotencyKey" to JsonPrimitive("different-fixed-key"))))
                val gate=java.util.concurrent.CountDownLatch(1)
                val futures=listOf(first to a,second to b).map{(store,value)->pool.submit<Boolean>{gate.await();runCatching{store.write(value)}.isSuccess}}
                gate.countDown();val results=futures.map{it.get(10,java.util.concurrent.TimeUnit.SECONDS)}
                assertEquals("Exactly one immutable request may win for the same identity",1,results.count{it})
                val winner=if(results[0])a else b
                assertEquals(winner,first.read(identity));assertEquals(winner,second.read(identity))
                assertTrue(runCatching{second.clear(if(results[0])b else a)}.isFailure)
                assertEquals(winner,first.read(identity));first.clear(winner);assertNull(second.read(identity))
            } finally {dir.deleteRecursively()}
        }} finally {pool.shutdownNow()}
    }

}
