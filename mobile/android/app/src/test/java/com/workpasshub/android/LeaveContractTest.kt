package com.workpasshub.android

import com.workpasshub.android.data.*
import kotlinx.serialization.json.Json
import org.junit.Assert.*
import org.junit.Test

class LeaveContractTest {
    @Test fun wholeDateRangesAreBoundedWithoutPretendingToBePaidDays() {
        val draft = LeaveDraft(startOn = "2026-10-01", endOn = "2026-10-31", reason = "Family visit")
        assertNull(LeaveValidation.validate(draft))
        assertEquals("invalid_leave_range", LeaveValidation.validate(draft.copy(endOn = "2026-11-01")))
        assertEquals("invalid_leave_range", LeaveValidation.validate(draft.copy(endOn = "2026-09-30")))
        assertEquals("leave_reason_required", LeaveValidation.validate(draft.copy(reason = " ")))
    }
    @Test fun invalidTypesAndDatesAreRejected() {
        assertEquals("invalid_leave_type", LeaveValidation.validate(LeaveDraft(leaveType = "unknown", reason = "test")))
        assertEquals("invalid_date", LeaveValidation.validate(LeaveDraft(startOn = "2026-02-30", reason = "test")))
    }
    @Test fun serverDecidesPerRowActionsEvenWhenRoleCanReview() {
        val page = Json.decodeFromString<LeavePage>("""{"items":[{"id":"r","personId":"self","personName":"Test worker","leaveType":"annual","startOn":"2026-10-27","endOn":"2026-10-28","reason":"Study","status":"pending","version":3,"canReview":false,"canCancel":true}],"total":1,"page":1,"pageSize":20,"canReview":true}""")
        assertTrue(page.canReview)
        assertFalse(page.items.single().canReview)
        assertTrue(page.items.single().canCancel)
        assertEquals(3, page.items.single().version)
    }
    @Test fun editingDraftRetainsIntentForNetworkRetry() {
        val draft = LeaveDraft(reason = "Study")
        assertEquals(draft.idempotencyKey, draft.copy(reason = "Study day").idempotencyKey)
    }
}
