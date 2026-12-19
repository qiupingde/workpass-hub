package com.workpasshub.android

import com.workpasshub.android.ui.LeavePreviewEpoch
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LeavePreviewEpochTest {
    @Test fun revisitingTheSameDraftCannotRestoreAnOlderNoWarningResult() {
        val gate = LeavePreviewEpoch()
        val firstA = gate.advance()
        gate.advance() // Edit A to B.
        gate.advance() // Edit B back to A: equal values do not restore old authority.
        val latestA = gate.advance()
        var result = "pending"
        if (gate.isCurrent(latestA)) result = "warning"
        if (gate.isCurrent(firstA)) result = "clear"
        assertEquals("warning", result)
    }

    @Test fun retryAndCloseInvalidateLateSuccessesAndFailures() {
        val gate = LeavePreviewEpoch()
        val first = gate.advance()
        val retry = gate.advance()
        var state = "pending"
        if (gate.isCurrent(retry)) state = "success"
        if (gate.isCurrent(first)) state = "unavailable"
        assertEquals("success", state)
        gate.advance() // Close, edit, or invalidate identity.
        assertFalse(gate.isCurrent(retry))
        assertTrue(gate.isCurrent(gate.advance()))
    }
}
