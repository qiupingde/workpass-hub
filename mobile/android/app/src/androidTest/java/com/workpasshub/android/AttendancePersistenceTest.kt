package com.workpasshub.android

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.workpasshub.android.data.attendance.*
import com.workpasshub.android.sync.AttendanceIdentity
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.util.UUID

/** Dedicated disposable test database only; this never uses the user's actual outbox. */
@RunWith(AndroidJUnit4::class)
class AttendancePersistenceTest {
    private val context get()=InstrumentationRegistry.getInstrumentation().targetContext
    private val identity=AttendanceIdentity("https://learning.invalid/","isolated-user","isolated-company","isolated-person")
    // SQLiteOpenHelper is not AutoCloseable on API 26; call its close method
    // explicitly instead of Kotlin's AutoCloseable.use runtime cast.
    private inline fun <T> AttendanceOutbox.withStore(block: (AttendanceOutbox) -> T): T = try { block(this) } finally { close() }
    private fun row(id:String="event-isolated-123")=OutboxEnvelope(identity,id,"session-isolated-123",123456789,buildJsonObject {put("action","clock_in");put("collectedAt",123456789);put("marker","private-location-marker")})
    @Test fun encryptedQueueSurvivesReopenAndNeverRebindsOrMutatesOriginalPayload() {
        val name="qa-outbox-${UUID.randomUUID()}.db"
        try {
            AttendanceOutbox(context,name=name).withStore {store->
                val first=store.enqueue(row());assertEquals(first.sequence,store.enqueue(row()).sequence)
                assertEquals("attendance_event_changed",runCatching {store.enqueue(row().copy(capturedAt=123456790))}.exceptionOrNull()?.message)
                assertTrue(store.list(identity.copy(userId="other-user")).isEmpty());assertTrue(store.list(identity.copy(personId="new-binding")).isEmpty())
                assertTrue(store.markSending(identity,first.envelope.clientEventId))
                store.readableDatabase.rawQuery("SELECT payload FROM attendance_outbox",null).use {cursor->assertTrue(cursor.moveToFirst());assertFalse(cursor.getBlob(0).toString(Charsets.UTF_8).contains("private-location-marker"))}
            }
            AttendanceOutbox(context,name=name).withStore {store->
                store.resume(identity)
                val restored=store.list(identity).single();assertEquals(row(),restored.envelope);assertEquals(OutboxState.PENDING,restored.state);assertEquals(1,restored.attempts)
                store.markSending(identity,restored.envelope.clientEventId)
                store.finish(identity,restored.envelope.clientEventId,OutboxState.RECEIVED,receipt=buildJsonObject {put("disposition","rejected")})
                val receipt=store.list(identity).single();assertEquals("rejected",receipt.receipt!!["disposition"]!!.jsonPrimitive.content)
                assertEquals(123456789L,receipt.envelope.capturedAt)
            }
        } finally {context.deleteDatabase(name)}
    }
    @Test fun capacityAndCorruptionAreExplicitFailuresNotSilentDrops() {
        val name="qa-outbox-${UUID.randomUUID()}.db"
        try {
            AttendanceOutbox(context,name=name,maxPending=1).withStore {store->
                store.enqueue(row())
                assertEquals("attendance_queue_full",runCatching {store.enqueue(row("event-isolated-456"))}.exceptionOrNull()?.message)
                assertEquals(1,store.list(identity).size)
                store.writableDatabase.execSQL("UPDATE attendance_outbox SET payload=X'00'")
                assertTrue(runCatching {store.list(identity)}.isFailure)
                store.readableDatabase.rawQuery("SELECT COUNT(*) FROM attendance_outbox",null).use {c->assertTrue(c.moveToFirst());assertEquals(1,c.getInt(0))}
            }
        } finally {context.deleteDatabase(name)}
    }
    @Test fun ciphertextCannotBeMovedToAnotherIdentityOrEvent() {
        val crypto=AttendanceCrypto();val plain="isolated evidence".toByteArray();val encrypted=crypto.encrypt("scope-a:event-a",plain)
        assertArrayEquals(plain,crypto.decrypt("scope-a:event-a",encrypted))
        assertTrue(runCatching {crypto.decrypt("scope-b:event-a",encrypted)}.isFailure)
        assertTrue(runCatching {crypto.decrypt("scope-a:event-b",encrypted)}.isFailure)
    }
}
