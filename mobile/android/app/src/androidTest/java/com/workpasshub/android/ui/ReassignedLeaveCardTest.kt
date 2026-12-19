package com.workpasshub.android.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.data.ReassignedLeaveApprover
import com.workpasshub.android.data.ReassignedLeaveItem
import com.workpasshub.android.data.entitlement.EntitlementIdentity
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class ReassignedLeaveCardTest {
    @get:Rule val compose = createComposeRule()
    @Test fun discoveryFailureShowsRetryAndClearsAfterRecovery() {
        val identity = EntitlementIdentity("https://test.invalid", "reviewer", "company", "member", null, "hr", listOf("leave.approve"))
        var state by mutableStateOf(ReassignedLeaveController.State(identity, problem = ReassignedLeaveController.Problem.READ))
        var attempts = 0
        compose.setContent { MaterialTheme {
            if (showReassignedSection(state) && state.problem != null) ReassignedFailureNotice(state) {
                attempts++; state = state.copy(available = true, problem = null)
            }
        } }
        compose.onNodeWithTag("reassigned-retry").assertIsDisplayed().performClick()
        compose.runOnIdle { assertEquals(1, attempts) }
        compose.onNodeWithTag("reassigned-retry").assertDoesNotExist()
    }
    @Test fun rendersCandidateAndDisablesActionsWhileBusy() {
        val row = ReassignedLeaveItem("synthetic", "p", "Synthetic worker", "annual", "2030-01-07", "2030-01-07", "Synthetic reason", 2, 480, "Annual", emptyMap(), 1, 1, listOf(ReassignedLeaveApprover("reviewer", "Reviewer", "pending")))
        var enabled by mutableStateOf(true)
        var action = ""
        compose.setContent { MaterialTheme { ReassignedLeaveCard(row, enabled) { action = it.second } } }
        compose.onNodeWithText("Synthetic worker").assertIsDisplayed()
        compose.onNodeWithTag("reassigned-approve-synthetic").performClick()
        compose.runOnIdle { assertEquals("approved", action); enabled = false }
        compose.onNodeWithTag("reassigned-approve-synthetic").assertIsNotEnabled()
        compose.onNodeWithTag("reassigned-reject-synthetic").assertIsNotEnabled()
    }
}
