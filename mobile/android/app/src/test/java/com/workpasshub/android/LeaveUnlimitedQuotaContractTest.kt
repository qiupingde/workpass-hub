package com.workpasshub.android

import com.workpasshub.android.data.LeaveBalance
import com.workpasshub.android.data.LeavePreview
import com.workpasshub.android.data.entitlement.LeaveRevocation
import com.workpasshub.android.ui.leaveUsageNoteId
import com.workpasshub.android.ui.leavePendingLabelId
import com.workpasshub.android.ui.leaveLimitedQuotaNoteId
import com.workpasshub.android.ui.unlimitedRevocationNoteId
import kotlinx.serialization.json.Json
import org.junit.Assert.*
import org.junit.Test

class LeaveUnlimitedQuotaContractTest {
    private val json = Json { ignoreUnknownKeys = true }
    @Test fun unlimitedPreviewUsesServerDecisionWithoutInventingAvailableMinutes() {
        val preview = json.decodeFromString<LeavePreview>("""{"managed":true,"canSubmit":true,"durationMinutes":480,"quotaMode":"unlimited"}""")
        assertTrue(preview.canSubmit)
        assertEquals("unlimited", preview.quotaMode)
        assertNull(preview.availableMinutes)
        val old = json.decodeFromString<LeavePreview>("""{"managed":true,"canSubmit":false,"durationMinutes":480,"availableMinutes":-480}""")
        assertNull(old.quotaMode)
        assertEquals(-480, old.availableMinutes)
    }
    @Test fun unlimitedBalanceKeepsLegacyNumericWireFieldAndExplicitMode() {
        val base = """"personId":"p","personName":"Worker","policyId":"q","policyKey":"k","policyName":"Leave","policyCode":"U","year":2030,"dailyMinutes":480,"grantedMinutes":0,"accruedMinutes":0,"adjustedMinutes":0,"reservedMinutes":0,"usedMinutes":480,"accrualDueMinutes":0,"availableMinutes":0,"version":1"""
        val current = json.decodeFromString<LeaveBalance>("{" + base + ",\"quotaMode\":\"unlimited\"}")
        assertEquals("unlimited", current.quotaMode)
        assertEquals(480, current.usedMinutes)
        val old = json.decodeFromString<LeaveBalance>("{" + base + "}")
        assertNull(old.quotaMode)
    }
    @Test fun unlimitedUsesPendingTimeAndDoesNotDescribeQuotaReservation() {
        assertEquals(R.string.leave_unlimited_usage_note, leaveUsageNoteId("unlimited"))
        assertEquals(R.string.leave_unlimited_pending, leavePendingLabelId("unlimited"))
        assertEquals(R.string.leave_preview_note, leaveUsageNoteId(null))
        assertEquals(R.string.leave_balance_reserved, leavePendingLabelId(null))
        assertEquals(R.string.leave_limited_quota_note, leaveLimitedQuotaNoteId(true))
        assertEquals(R.string.leave_balance_note, leaveLimitedQuotaNoteId(false))
        assertEquals(R.string.leave_unlimited_revocation_pending, unlimitedRevocationNoteId("pending"))
        assertEquals(R.string.leave_unlimited_revocation_approved, unlimitedRevocationNoteId("approved"))
        assertEquals(R.string.leave_unlimited_revocation_stopped, unlimitedRevocationNoteId("rejected"))
    }
    @Test fun revocationKeepsFrozenQuotaModeAndNullRefund() {
        val value = json.decodeFromString<LeaveRevocation>("""{"id":"r","requestId":"l","personId":"p","personName":"Worker","version":1,"status":"approved","requestedBy":"u","requestedAt":1,"reason":"example","reviewedAt":2,"reviewReason":"ok","leaveStartOn":"2030-09-10","leaveEndOn":"2030-09-10","coverageMinutes":480,"refund":null,"refundDestination":"none","expiredRefundTicks":null,"canReview":false,"canCancel":false,"blockers":[],"quotaMode":"unlimited"}""")
        assertEquals("unlimited", value.quotaMode)
        assertNull(value.refund)
        value.validate()
    }
}
