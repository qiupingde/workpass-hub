package com.workpasshub.android

import com.workpasshub.android.data.LeaveWithdrawalJournal
import com.workpasshub.android.data.PendingLeaveWithdrawal
import com.workpasshub.android.data.PrivatePreferences
import com.workpasshub.android.data.entitlement.EntitlementIdentity
import org.junit.Assert.*
import org.junit.Test
import java.util.UUID

class LeaveWithdrawalJournalTest {
    private class Memory : PrivatePreferences {
        val data = mutableMapOf<String, String>()
        var fail = false
        override fun get(name: String) = getStrict(name)
        override fun getStrict(name: String): String? { check(!fail); return data[name] }
        override fun putDurable(name: String, value: String?) { check(!fail); if (value == null) data.remove(name) else data[name] = value }
    }
    private val identity = EntitlementIdentity("https://synthetic.test/", "user", "company", "member", "person", "employee", listOf("self.read"))
    private val pending = PendingLeaveWithdrawal("request", 1, UUID.randomUUID().toString())

    @Test fun pendingIsIsolatedAndCannotBeOverwrittenOrClearedByAnotherCommand() {
        val memory = Memory(); val journal = LeaveWithdrawalJournal(memory)
        journal.write(identity, pending)
        assertEquals(pending, journal.read(identity.copy(role = "hr", permissions = emptyList())))
        assertNull(journal.read(identity.copy(companyId = "other")))
        assertNull(journal.read(identity.copy(personId = "other")))
        assertNull(journal.read(identity.copy(server = "https://other.test/")))
        assertThrows(IllegalStateException::class.java) { journal.write(identity, pending.copy(key = UUID.randomUUID().toString())) }
        assertThrows(IllegalStateException::class.java) { journal.clear(identity, pending.copy(version = 2)) }
        assertEquals(pending, journal.read(identity))
        journal.clear(identity, pending); assertNull(journal.read(identity))
    }
    @Test fun corruptOrUnreadableJournalNeverLooksEmpty() {
        val memory = Memory(); val journal = LeaveWithdrawalJournal(memory)
        journal.write(identity, pending); memory.data[memory.data.keys.single()] = "corrupt"
        assertThrows(IllegalStateException::class.java) { journal.read(identity) }
        assertThrows(IllegalStateException::class.java) { journal.write(identity, pending) }
        memory.fail = true
        assertThrows(IllegalStateException::class.java) { journal.read(identity) }
    }
}
