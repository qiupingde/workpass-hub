package com.workpasshub.android

import androidx.activity.compose.setContent
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.Column
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.data.ApiException
import com.workpasshub.android.data.LeaveRequest
import com.workpasshub.android.i18n.AppLanguage
import com.workpasshub.android.ui.LeaveRequestProgress
import com.workpasshub.android.ui.LeaveApprovalStatusCheck
import com.workpasshub.android.ui.WorkPassTheme
import org.junit.Assert.assertEquals
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Component test with synthetic data; no approval availability is inferred. */
@RunWith(AndroidJUnit4::class)
class LeaveApprovalHelpUiTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val languages get() = (compose.activity.application as WorkPassApplication).languages
    private var previous: AppLanguage? = null
    @After fun restore() { previous?.let { lang -> compose.activityRule.scenario.onActivity { languages.select(lang, it) } } }

    private fun render(language: AppLanguage, status: String = "pending", isOwner: Boolean = true) {
        previous = previous ?: languages.currentState().selected
        compose.activityRule.scenario.onActivity { languages.select(language, it) }
        compose.waitUntil(20_000) { languages.currentState().effective == language }
        val row = LeaveRequest(id = "synthetic", personId = "person", leaveType = "annual", startOn = "2030-01-07", endOn = "2030-01-07", reason = "synthetic", status = status, version = 1, managed = true)
        compose.activityRule.scenario.onActivity { activity ->
            activity.setContent { WorkPassTheme { Column(Modifier.verticalScroll(rememberScrollState())) { LeaveRequestProgress(row, "Asia/Singapore", isOwner = isOwner) } } }
        }
        compose.waitForIdle()
    }
    @Test fun ownerCanOpenEnglishHelp() {
        render(AppLanguage.ENGLISH)
        compose.onNodeWithTag("leave-approval-help-text-synthetic").assertDoesNotExist()
        compose.onNodeWithTag("leave-approval-help-synthetic").performClick()
        compose.onNodeWithTag("leave-approval-help-text-synthetic").performScrollTo()
        compose.onNodeWithText("Reviewers are fixed for this request, and their current eligibility is checked at each decision. If a required approval cannot be completed because a reviewer is no longer eligible, withdraw the request and resubmit after HR repairs the workflow.").assertIsDisplayed()
    }
    @Test fun ownerCanOpenChineseHelp() {
        render(AppLanguage.CHINESE)
        compose.onNodeWithTag("leave-approval-help-synthetic").performClick()
        compose.onNodeWithTag("leave-approval-help-text-synthetic").performScrollTo()
        compose.onNodeWithText("本申请的审批人已固定，每次审批仍会检查当前资格。如审批人失去资格导致必要审批无法完成，请撤回申请，待 HR 修复流程后重新提交。").assertIsDisplayed()
    }
    @Test fun helpIsAbsentForOtherEmployeesAndCompletedRequests() {
        render(AppLanguage.ENGLISH, isOwner = false)
        compose.onNodeWithTag("leave-approval-help-synthetic").assertDoesNotExist()
        render(AppLanguage.ENGLISH, status = "approved")
        compose.onNodeWithTag("leave-approval-help-synthetic").assertDoesNotExist()
    }
    @Test fun checkShowsAdvisoryAndHandlesFailure() {
        previous = previous ?: languages.currentState().selected
        compose.activityRule.scenario.onActivity { languages.select(AppLanguage.ENGLISH, it) }
        compose.waitUntil(20_000) { languages.currentState().effective == AppLanguage.ENGLISH }
        var status = "needs_attention"
        var refreshes = 0
        compose.activityRule.scenario.onActivity { activity ->
            activity.setContent { WorkPassTheme { Column(Modifier.verticalScroll(rememberScrollState())) {
                LeaveApprovalStatusCheck("synthetic", onRefresh = { refreshes++ }) { if (status == "error") error("synthetic") else if (status == "conflict") throw ApiException("synthetic", 409) else status }
            } } }
        }
        compose.onNodeWithTag("leave-approval-check-synthetic").performClick()
        compose.onNodeWithText("A required approval may not be possible. Contact HR.").assertIsDisplayed()
        compose.runOnIdle { status = "not_detected" }
        compose.onNodeWithTag("leave-approval-check-synthetic").performClick()
        compose.onNodeWithText("No eligibility problem was detected at the time of this check. Approval is not guaranteed.").assertIsDisplayed()
        compose.runOnIdle { status = "conflict" }
        compose.onNodeWithTag("leave-approval-check-synthetic").performClick()
        compose.onNodeWithText("The request or approval may have changed. Refresh the leave list and try again.").assertIsDisplayed()
        compose.onNodeWithTag("leave-approval-refresh-synthetic").performClick()
        compose.runOnIdle { assertEquals(1, refreshes); status = "error" }
        compose.onNodeWithTag("leave-approval-refresh-synthetic").assertDoesNotExist()
        compose.onNodeWithTag("leave-approval-check-synthetic").performClick()
        compose.onNodeWithText("Unable to check now. Contact HR.").assertIsDisplayed()
    }
}
