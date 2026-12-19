package com.workpasshub.android

import com.workpasshub.android.data.attendance.AttendanceCorrection
import com.workpasshub.android.ui.AttendanceViewState
import com.workpasshub.android.ui.withAttendanceCorrection
import org.junit.Assert.assertEquals
import org.junit.Test

class AttendanceReviewDraftTest {
    private val row = AttendanceCorrection(id = "one", version = 1, personId = "person", personName = "Synthetic", businessDate = "2025-03-01", requestedBy = "worker", requestedByName = "Worker", createdAt = 0, status = "pending", reason = "Synthetic", sourceFingerprint = "test", canReview = true)
    private val state = AttendanceViewState(companyId = "company", companyName = "Synthetic", reviewDraftId = "one", reviewDraftVersion = 1, reviewDraftReason = "draft")

    @Test fun draftSurvivesSameAuthorizedVersionOnly() {
        assertEquals("draft", withAttendanceCorrection(state, row).reviewDraftReason)
        assertEquals("", withAttendanceCorrection(state, row.copy(version = 2)).reviewDraftReason)
        assertEquals("", withAttendanceCorrection(state, row.copy(id = "two")).reviewDraftReason)
        assertEquals("", withAttendanceCorrection(state, row.copy(canReview = false, canReject = false)).reviewDraftReason)
        assertEquals("draft", withAttendanceCorrection(state, row.copy(canReview = false, canReject = true)).reviewDraftReason)
    }
}
