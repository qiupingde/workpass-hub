package com.workpasshub.android

import com.workpasshub.android.data.LeavePreview
import kotlinx.serialization.json.Json
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LeaveEmploymentWarningContractTest {
    private val json = Json { ignoreUnknownKeys = true }
    @Test fun warningIsOptionalAndNeverChangesSubmissionEligibility() {
        val old = json.decodeFromString<LeavePreview>("""{"managed":false,"canSubmit":true,"durationMinutes":0}""")
        val warned = json.decodeFromString<LeavePreview>("""{"managed":false,"canSubmit":true,"durationMinutes":0,"employmentEndConflict":true}""")
        assertFalse(old.employmentEndConflict)
        assertTrue(warned.employmentEndConflict)
        assertTrue(warned.canSubmit)
    }
}
