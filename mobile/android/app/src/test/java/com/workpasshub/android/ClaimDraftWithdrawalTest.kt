package com.workpasshub.android

import com.workpasshub.android.ui.canWithdrawClaimDraft
import org.junit.Assert.*
import org.junit.Test

class ClaimDraftWithdrawalTest {
    @Test fun withdrawalRequiresCapabilityReasonAndSettledUploads() {
        fun allowed(capability: Boolean = true, locked: Boolean = false, loading: Boolean = false, unavailable: Boolean = false, unlinked: Int = 0, staged: Boolean = false, editing: Boolean = false, reason: String = "Changed account") =
            canWithdrawClaimDraft(capability, locked, loading, unavailable, unlinked, staged, editing, reason)
        assertTrue(allowed())
        assertFalse(allowed(capability = false))
        assertFalse(allowed(locked = true))
        assertFalse(allowed(loading = true))
        assertFalse(allowed(unavailable = true))
        assertFalse(allowed(unlinked = 1))
        assertFalse(allowed(staged = true))
        assertFalse(allowed(editing = true))
        assertFalse(allowed(reason = "  "))
    }
}
