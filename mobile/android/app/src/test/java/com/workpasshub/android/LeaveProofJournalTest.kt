package com.workpasshub.android

import com.workpasshub.android.data.LeaveMedicalMetadata
import com.workpasshub.android.data.LeaveProofJournal
import com.workpasshub.android.data.PrivatePreferences
import org.junit.Assert.*
import org.junit.Test
import java.util.UUID

class LeaveProofJournalTest {
    private class Memory : PrivatePreferences {
        val values = mutableMapOf<String, String>(); var broken = false
        override fun get(name: String): String? = values[name]
        override fun getStrict(name: String): String? { if (broken) error("unreadable"); return values[name] }
        override fun putDurable(name: String, value: String?) { if (value == null) values.remove(name) else values[name] = value }
    }
    @Test fun recoveredKeyIsScopedAndStoresNoMedicalFields() {
        val store = Memory(); val scope = LeaveProofJournal.scope("https://example.test", "user", "company", "request")
        assertEquals(scope, LeaveProofJournal.scope("https://example.test/", "user", "company", "request"))
        assertNotEquals(scope, LeaveProofJournal.scope("https://other.test", "user", "company", "request"))
        assertNotEquals(scope, LeaveProofJournal.scope("https://example.test", "user", "company", "other-request"))
        val details = LeaveMedicalMetadata("2030-01-01", 2, "Private clinic")
        val digest = LeaveProofJournal.fingerprint("private.pdf", "application/pdf", "content-hash", details)
        val item = digest to UUID.randomUUID().toString()
        LeaveProofJournal(store).write(scope, item)
        assertEquals(item, LeaveProofJournal(store).read(scope))
        assertNull(LeaveProofJournal(store).read(LeaveProofJournal.scope("https://example.test", "other", "company", "request")))
        assertNull(LeaveProofJournal(store).read(LeaveProofJournal.scope("https://example.test", "user", "other", "request")))
        assertFalse(store.values.toString().contains("Private clinic")); assertFalse(store.values.toString().contains("private.pdf"))
        assertNotEquals(digest, LeaveProofJournal.fingerprint("private.pdf", "application/pdf", "content-hash", details.copy(clinic = "changed")))
        assertTrue(runCatching { LeaveProofJournal(store).write(scope, digest to UUID.randomUUID().toString()) }.isFailure)
        assertTrue(runCatching { LeaveProofJournal(store).clear(scope, digest to UUID.randomUUID().toString()) }.isFailure)
        LeaveProofJournal(store).clear(scope, item); assertNull(LeaveProofJournal(store).read(scope))
    }
    @Test fun corruptOrUnreadableStateDoesNotBecomeAnEmptyJournal() {
        val store = Memory(); val scope = LeaveProofJournal.scope("https://example.test", "u", "c", "r"); val journal = LeaveProofJournal(store)
        journal.write(scope, "a".repeat(64) to UUID.randomUUID().toString())
        store.values[store.values.keys.single()] = "bad"
        assertTrue(runCatching { journal.read(scope) }.isFailure)
        assertTrue(runCatching { journal.write(scope, "b".repeat(64) to UUID.randomUUID().toString()) }.isFailure)
        store.broken = true; assertTrue(runCatching { journal.read(scope) }.isFailure)
    }
}
