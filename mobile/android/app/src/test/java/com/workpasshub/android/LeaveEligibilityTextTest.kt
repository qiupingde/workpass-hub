package com.workpasshub.android

import com.workpasshub.android.ui.leaveEligibilityLabelId
import com.workpasshub.android.data.LeavePreview
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class LeaveEligibilityTextTest {
    @Test fun `known eligibility blockers have labels while unknown text is preserved`() {
        assertEquals(R.string.leave_eligibility_scope, leaveEligibilityLabelId("This leave policy does not apply to you."))
        assertEquals(R.string.leave_eligibility_employment, leaveEligibilityLabelId("Confirmed employment must cover the requested leave dates."))
        assertEquals(R.string.leave_eligibility_waiting, leaveEligibilityLabelId("The policy waiting period has not been completed for these dates."))
        assertEquals(R.string.leave_blocker_insufficient_balance, leaveEligibilityLabelId("changed", "insufficient_balance"))
        assertEquals(R.string.leave_blocker_workflow_not_published, leaveEligibilityLabelId("Publish an approval workflow before submitting policy-based leave."))
        assertNull(leaveEligibilityLabelId("An unknown server message."))
        assertEquals(R.string.leave_eligibility_waiting, leaveEligibilityLabelId("A changed server message.", "waiting_period"))
        assertNull(leaveEligibilityLabelId("An unknown server message.", "future_code"))
        val json = Json { ignoreUnknownKeys = true }
        val legacy = json.decodeFromString<LeavePreview>("""{"managed":true,"canSubmit":false,"durationMinutes":0,"blockers":["old"]}""")
        assertEquals(emptyList<Any>(), legacy.eligibilityBlockers)
        assertEquals(emptyList<Any>(), legacy.blockerCodes)
        val coded = json.decodeFromString<LeavePreview>("""{"managed":true,"canSubmit":false,"durationMinutes":0,"blockers":["translated"],"blockerCodes":[{"index":0,"code":"insufficient_balance"}]}""")
        assertEquals("insufficient_balance", coded.blockerCodes.single().code)
        val modern = json.decodeFromString<LeavePreview>("""{"managed":true,"canSubmit":false,"durationMinutes":0,"blockers":["changed"],"eligibilityBlockers":[{"index":0,"code":"waiting_period"}]}""")
        assertEquals("waiting_period", modern.eligibilityBlockers.single().code)
    }
}
