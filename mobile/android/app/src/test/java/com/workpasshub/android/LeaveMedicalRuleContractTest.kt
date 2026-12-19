package com.workpasshub.android

import com.workpasshub.android.data.LeavePreview
import com.workpasshub.android.data.LeaveRequest
import kotlinx.serialization.json.Json
import org.junit.Assert.*
import org.junit.Test

class LeaveMedicalRuleContractTest {
    private val json = Json { ignoreUnknownKeys = true }

    @Test fun olderResponsesAndFrozenRulesDecode() {
        val old = json.decodeFromString<LeavePreview>("""{"managed":true,"canSubmit":true,"durationMinutes":480}""")
        assertNull(old.medicalEvidence)
        val preview = json.decodeFromString<LeavePreview>("""{"managed":true,"canSubmit":true,"durationMinutes":480,"medicalEvidence":{"requiredBeforeFinalApproval":true,"dueOn":"2030-03-08"}}""")
        assertEquals(true, preview.medicalEvidence?.requiredBeforeFinalApproval)
        assertEquals("2030-03-08", preview.medicalEvidence?.dueOn)
        val request = json.decodeFromString<LeaveRequest>("""{"id":"r","personId":"p","leaveType":"sick","startOn":"2030-03-06","endOn":"2030-03-06","reason":"test","status":"pending","version":1,"medicalEvidence":{"requiredBeforeFinalApproval":true,"dueOn":"2030-03-08"}}""")
        assertEquals(preview.medicalEvidence, request.medicalEvidence)
    }
}
