package com.workpasshub.android.data

import com.workpasshub.android.data.entitlement.EntitlementIdentity
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.util.UUID

/** Only an opaque request ID, version and idempotency key; never leave reason or dates. */
@Serializable internal data class PendingLeaveWithdrawal(val requestId: String, val version: Int, val key: String, val roster: Boolean = false) {
    fun validate() {
        require(requestId.isNotBlank() && requestId.length <= 100 && version > 0)
        require(runCatching { UUID.fromString(key).toString() == key }.getOrDefault(false))
    }
}

internal class LeaveWithdrawalJournal(private val store: PrivatePreferences) {
    companion object { private val lock = Any() }
    private val json = Json { ignoreUnknownKeys = false }
    private fun key(identity: EntitlementIdentity) = "leave-withdraw-v1:${identity.journalScope}"
    private fun readLocked(identity: EntitlementIdentity): PendingLeaveWithdrawal? {
        return try {
            val raw = store.getStrict(key(identity)) ?: return null
            require(raw.length <= 512)
            json.decodeFromString<PendingLeaveWithdrawal>(raw).also { it.validate() }
        } catch (e: Exception) { throw IllegalStateException("leave_withdrawal_storage_unavailable", e) }
    }
    fun read(identity: EntitlementIdentity): PendingLeaveWithdrawal? = synchronized(lock) { readLocked(identity) }
    fun write(identity: EntitlementIdentity, item: PendingLeaveWithdrawal) = synchronized(lock) {
        item.validate()
        val previous = readLocked(identity)
        check(previous == null || previous == item) { "leave_withdrawal_uncertain" }
        store.putDurable(key(identity), json.encodeToString(item))
    }
    fun clear(identity: EntitlementIdentity, expected: PendingLeaveWithdrawal) = synchronized(lock) {
        check(readLocked(identity) == expected) { "leave_withdrawal_storage_unavailable" }
        store.putDurable(key(identity), null)
    }
}
