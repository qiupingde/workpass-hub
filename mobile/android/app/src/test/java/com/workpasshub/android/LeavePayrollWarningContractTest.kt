package com.workpasshub.android

import com.workpasshub.android.data.LeavePreview
import kotlinx.serialization.json.Json
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LeavePayrollWarningContractTest {
    private val json = Json { ignoreUnknownKeys = true }

    @Test fun payrollProtectionIsOptionalForOlderServersAndShownWhenPresent() {
        val legacy = json.decodeFromString<LeavePreview>("""{"managed":true,"canSubmit":true,"durationMinutes":480}""")
        val protectedPreview = json.decodeFromString<LeavePreview>("""{"managed":true,"canSubmit":true,"durationMinutes":480,"payrollProtected":true}""")
        assertFalse(legacy.payrollProtected)
        assertTrue(protectedPreview.payrollProtected)
    }
}
