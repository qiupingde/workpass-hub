package com.workpasshub.android

import com.workpasshub.android.ui.attendanceLivenessResource
import org.junit.Assert.assertEquals
import org.junit.Test

class AttendanceLivenessResourceTest {
    @Test fun explicitStatesRemainDistinctAndUnknownDoesNotImplySuccess() {
        assertEquals(R.string.attendance_liveness_passed, attendanceLivenessResource("passed"))
        assertEquals(R.string.attendance_liveness_failed, attendanceLivenessResource("failed"))
        assertEquals(R.string.attendance_liveness_unavailable, attendanceLivenessResource("unavailable"))
        assertEquals(R.string.attendance_liveness_not_requested, attendanceLivenessResource("not_requested"))
        assertEquals(R.string.attendance_liveness_not_configured, attendanceLivenessResource("not_configured"))
        assertEquals(R.string.attendance_liveness_unknown, attendanceLivenessResource(null))
        assertEquals(R.string.attendance_liveness_unknown, attendanceLivenessResource("future_status"))
    }
}
