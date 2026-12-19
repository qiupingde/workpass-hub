package com.workpasshub.android

import com.workpasshub.android.ui.claimErrorResource
import com.workpasshub.android.ui.claimKnownFailure
import com.workpasshub.android.ui.claimFailureIsDefinite
import org.junit.Assert.*
import org.junit.Test

class ClaimQuotaFailureTest {
    @Test fun quotaCorruptionIsDefiniteAndShowsLocalizedRecoveryGuidance() {
        assertTrue(claimKnownFailure("CLAIM_QUOTA_CORRUPT"))
        assertEquals(R.string.claim_quota_integrity, claimErrorResource("CLAIM_QUOTA_CORRUPT"))
        assertFalse(claimKnownFailure("UNKNOWN_TRANSPORT_FAILURE"))
    }

    @Test fun changedApplicantIsDefiniteAndShowsEligibilityGuidance() {
        assertTrue(claimKnownFailure("CLAIM_APPLICANT_CHANGED"))
        assertEquals(R.string.claim_error_4, claimErrorResource("CLAIM_APPLICANT_CHANGED"))
    }
    @Test fun rolledBackConflictIsDefiniteAndRequestsReload() {
        assertTrue(claimKnownFailure("CLAIM_STATE_CHANGED"))
        assertEquals(R.string.claim_state_changed, claimErrorResource("CLAIM_STATE_CHANGED"))
        assertTrue(claimFailureIsDefinite(409, "CLAIM_STATE_CHANGED", false))
        assertFalse(claimFailureIsDefinite(409, "CLAIM_STATE_CHANGED", true))
        assertFalse(claimFailureIsDefinite(500, "CLAIM_STATE_CHANGED", false))
        assertFalse(claimFailureIsDefinite(null, "CLAIM_STATE_CHANGED", false))
        assertFalse(claimFailureIsDefinite(409, "UNKNOWN", false))
    }
    @Test fun linkedFileRejectionIsDefinite() {
        assertTrue(claimFailureIsDefinite(400, "ATTACHMENT_IN_USE", false))
        assertEquals(R.string.claim_attachment_in_use, claimErrorResource("ATTACHMENT_IN_USE"))
        assertFalse(claimFailureIsDefinite(400, "ATTACHMENT_IN_USE", true))
    }
}
