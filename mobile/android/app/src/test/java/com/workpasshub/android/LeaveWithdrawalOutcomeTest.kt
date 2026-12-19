package com.workpasshub.android

import com.workpasshub.android.data.ApiException
import com.workpasshub.android.ui.leaveWithdrawalOutcomeUncertain
import kotlinx.serialization.SerializationException
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException

class LeaveWithdrawalOutcomeTest {
    @Test fun disconnectedOrUnusableResponsesCannotProveTheOutcome() {
        assertTrue(leaveWithdrawalOutcomeUncertain(IOException("disconnected")))
        assertTrue(leaveWithdrawalOutcomeUncertain(SerializationException("invalid")))
        assertTrue(leaveWithdrawalOutcomeUncertain(ApiException("invalid_response", 200)))
        assertTrue(leaveWithdrawalOutcomeUncertain(ApiException("timeout", 408)))
        assertTrue(leaveWithdrawalOutcomeUncertain(ApiException("server_error", 500)))
    }
    @Test fun ExplicitAuthorizationAndVersionRejectionsRemainSpecific() {
        assertFalse(leaveWithdrawalOutcomeUncertain(ApiException("signed_out", 401)))
        assertFalse(leaveWithdrawalOutcomeUncertain(ApiException("forbidden", 403)))
        assertFalse(leaveWithdrawalOutcomeUncertain(ApiException("conflict", 409)))
    }
}
