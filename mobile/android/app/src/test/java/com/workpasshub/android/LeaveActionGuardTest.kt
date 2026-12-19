package com.workpasshub.android

import com.workpasshub.android.data.LeaveRequest
import com.workpasshub.android.ui.canConfirmLeaveAction
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LeaveActionGuardTest {
    private val row = LeaveRequest(id = "request", personId = "person", leaveType = "annual", startOn = "2030-01-07", endOn = "2030-01-07", reason = "synthetic", status = "pending", version = 1, canCancel = true)
    private fun allowed(items: List<LeaveRequest>, busy: Boolean = false, loading: Boolean = false) = canConfirmLeaveAction(row, "cancel", items, busy, loading)

    @Test fun withdrawalRequiresSameCurrentVersionAndPermission() {
        assertTrue(allowed(listOf(row)))
        assertFalse(allowed(emptyList()))
        assertFalse(allowed(listOf(row.copy(id = "other"))))
        assertFalse(allowed(listOf(row.copy(version = 2))))
        assertFalse(allowed(listOf(row.copy(canCancel = false))))
        assertFalse(allowed(listOf(row.copy(snapshotIssue = true))))
        assertFalse(allowed(listOf(row), busy = true))
        assertFalse(allowed(listOf(row), loading = true))
    }

    @Test fun reviewRequiresCurrentReviewPermission() {
        assertFalse(canConfirmLeaveAction(row, "approved", listOf(row), false, false))
        assertTrue(canConfirmLeaveAction(row, "approved", listOf(row.copy(canReview = true)), false, false))
        assertFalse(canConfirmLeaveAction(row, "rejected", listOf(row.copy(canReview = true, version = 2)), false, false))
    }
}
