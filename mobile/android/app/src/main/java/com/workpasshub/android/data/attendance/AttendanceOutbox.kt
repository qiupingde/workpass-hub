package com.workpasshub.android.data.attendance

import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import com.workpasshub.android.sync.AttendanceIdentity
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject

/** Call on Dispatchers.IO. SQLite transaction durability precedes every visible "saved on device" state. */
class AttendanceOutbox(
    context: Context, private val cipher: OutboxCipher = AttendanceCrypto(),
    name: String = "attendance-outbox-v1.db", private val maxPending: Int = 1000,
) : SQLiteOpenHelper(context, name, null, 1) {
    private val json = Json { ignoreUnknownKeys = true }
    private val updates = MutableStateFlow(0L)
    val revision = updates.asStateFlow()
    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL("CREATE TABLE attendance_outbox (sequence INTEGER PRIMARY KEY AUTOINCREMENT, scope TEXT NOT NULL, event_id TEXT NOT NULL, payload BLOB NOT NULL, payload_hash TEXT NOT NULL, state TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, error_code TEXT, receipt BLOB, UNIQUE(scope,event_id))")
        db.execSQL("CREATE INDEX attendance_outbox_scope_state ON attendance_outbox(scope,state,sequence)")
    }
    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) { error("attendance_queue_migration_required") }
    private fun aad(scope: String, id: String, part: String) = "outbox-v1:$scope:$id:$part"
    private fun signal() { updates.value++ }

    @Synchronized fun enqueue(value: OutboxEnvelope): OutboxRecord {
        validateOutboxEnvelope(value)
        val scope = value.identity.scopeKey
        val plain = json.encodeToString(value).toByteArray()
        val hash = payloadHash(plain)
        val db = writableDatabase
        db.beginTransaction()
        try {
            db.rawQuery("SELECT payload_hash FROM attendance_outbox WHERE scope=? AND event_id=?", arrayOf(scope, value.clientEventId)).use { cursor ->
                if (cursor.moveToFirst()) {
                    require(cursor.getString(0) == hash) { "attendance_event_changed" }
                    db.setTransactionSuccessful()
                    return requireNotNull(find(value.identity, value.clientEventId))
                }
            }
            db.rawQuery("SELECT COUNT(*) FROM attendance_outbox WHERE scope=? AND state<>?", arrayOf(scope, OutboxState.RECEIVED.name)).use { cursor ->
                check(cursor.moveToFirst() && cursor.getInt(0) < maxPending) { "attendance_queue_full" }
            }
            val row = ContentValues().apply {
                put("scope", scope); put("event_id", value.clientEventId)
                put("payload", cipher.encrypt(aad(scope, value.clientEventId, "payload"), plain)); put("payload_hash", hash)
                put("state", OutboxState.PENDING.name)
            }
            check(db.insertOrThrow("attendance_outbox", null, row) > 0) { "attendance_storage_failed" }
            db.setTransactionSuccessful()
        } finally { db.endTransaction() }
        signal()
        return requireNotNull(find(value.identity, value.clientEventId))
    }
    @Synchronized fun list(identity: AttendanceIdentity, limit: Int = 1000): List<OutboxRecord> = readableDatabase.query(
        "attendance_outbox", null, "scope=?", arrayOf(identity.scopeKey), null, null, "CASE WHEN state='RECEIVED' THEN 1 ELSE 0 END, sequence DESC", limit.coerceIn(1,1000).toString(),
    ).use { cursor -> buildList { while (cursor.moveToNext()) add(read(cursor, identity)) }.sortedBy { it.sequence } }
    @Synchronized fun find(identity: AttendanceIdentity, eventId: String): OutboxRecord? = readableDatabase.query(
        "attendance_outbox", null, "scope=? AND event_id=?", arrayOf(identity.scopeKey, eventId), null, null, null,
    ).use { cursor -> if (cursor.moveToFirst()) read(cursor, identity) else null }
    private fun read(cursor: Cursor, identity: AttendanceIdentity): OutboxRecord {
        fun text(name: String) = cursor.getString(cursor.getColumnIndexOrThrow(name))
        fun bytes(name: String) = cursor.getBlob(cursor.getColumnIndexOrThrow(name))
        val id = text("event_id"); val scope = identity.scopeKey
        val plain = cipher.decrypt(aad(scope, id, "payload"), bytes("payload"))
        check(payloadHash(plain) == text("payload_hash")) { "attendance_queue_unreadable" }
        val envelope = json.decodeFromString<OutboxEnvelope>(plain.toString(Charsets.UTF_8))
        check(envelope.identity == identity && envelope.clientEventId == id) { "attendance_queue_unreadable" }
        val receiptIndex = cursor.getColumnIndexOrThrow("receipt")
        val receipt = if (cursor.isNull(receiptIndex)) null else json.decodeFromString<JsonObject>(cipher.decrypt(aad(scope,id,"receipt"), bytes("receipt")).toString(Charsets.UTF_8))
        return OutboxRecord(cursor.getLong(cursor.getColumnIndexOrThrow("sequence")), envelope, OutboxState.valueOf(text("state")), cursor.getInt(cursor.getColumnIndexOrThrow("attempts")), text("error_code"), receipt)
    }
    @Synchronized fun markSending(identity: AttendanceIdentity, id: String): Boolean {
        val values = ContentValues().apply { put("state", OutboxState.SENDING.name); putNull("error_code") }
        val db=writableDatabase
        db.beginTransaction()
        val updated: Int
        try {
            updated=db.update("attendance_outbox",values,"scope=? AND event_id=? AND state=?", arrayOf(identity.scopeKey,id,OutboxState.PENDING.name))
            if(updated==1) db.execSQL("UPDATE attendance_outbox SET attempts=attempts+1 WHERE scope=? AND event_id=?", arrayOf(identity.scopeKey,id))
            db.setTransactionSuccessful()
        } finally { db.endTransaction() }
        if(updated==1) signal()
        return updated==1
    }
    @Synchronized fun finish(identity: AttendanceIdentity, id: String, state: OutboxState, errorCode: String? = null, receipt: JsonObject? = null) {
        require(state != OutboxState.SENDING)
        val values=ContentValues().apply {
            put("state",state.name); if(errorCode==null)putNull("error_code")else put("error_code",errorCode.take(100))
            if(receipt!=null)put("receipt",cipher.encrypt(aad(identity.scopeKey,id,"receipt"),receipt.toString().toByteArray()))
        }
        check(writableDatabase.update("attendance_outbox",values,"scope=? AND event_id=? AND state<>?",arrayOf(identity.scopeKey,id,OutboxState.RECEIVED.name))==1) { "attendance_queue_state_changed" }
        signal()
    }
    /** Recover a killed upload by replaying exactly the original ID/payload, never inventing a new punch. */
    @Synchronized fun resume(identity: AttendanceIdentity, includeAuthRequired: Boolean = false) {
        val states=if(includeAuthRequired)arrayOf(OutboxState.SENDING.name,OutboxState.AUTH_REQUIRED.name)else arrayOf(OutboxState.SENDING.name)
        val marks=states.joinToString(",") { "?" }
        val values=ContentValues().apply {put("state",OutboxState.PENDING.name)}
        val count=writableDatabase.update("attendance_outbox",values,"scope=? AND state IN ($marks)",arrayOf(identity.scopeKey,*states))
        if(count>0)signal()
    }
}
