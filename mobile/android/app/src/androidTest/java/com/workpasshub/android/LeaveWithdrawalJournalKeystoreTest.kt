package com.workpasshub.android

import android.content.Context
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.workpasshub.android.data.LeaveWithdrawalJournal
import com.workpasshub.android.data.PendingLeaveWithdrawal
import com.workpasshub.android.data.SessionStore
import com.workpasshub.android.data.entitlement.EntitlementIdentity
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.util.UUID

@RunWith(AndroidJUnit4::class)
class LeaveWithdrawalJournalKeystoreTest {
    @Test fun encryptedRecordSurvivesStoreRecreationAndIsSubjectScoped() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val name = "synthetic-withdraw-" + UUID.randomUUID()
        val identity = EntitlementIdentity("https://synthetic.test/", "user", "company", "member", "person", "employee", listOf("self.read"))
        val pending = PendingLeaveWithdrawal("synthetic-request-id", 3, UUID.randomUUID().toString())
        val first = LeaveWithdrawalJournal(SessionStore(context, name))
        first.write(identity, pending)
        val raw = context.getSharedPreferences(name, Context.MODE_PRIVATE).all.toString()
        assertFalse(raw.contains(pending.requestId)); assertFalse(raw.contains(pending.key))
        val afterRestart = LeaveWithdrawalJournal(SessionStore(context, name))
        assertEquals(pending, afterRestart.read(identity))
        assertNull(afterRestart.read(identity.copy(companyId = "other")))
        afterRestart.clear(identity, pending)
        assertNull(afterRestart.read(identity))
    }
}
