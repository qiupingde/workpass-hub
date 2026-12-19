package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.i18n.AppLanguage
import com.workpasshub.android.ui.WorkPassViewModel
import org.junit.After
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Isolated synthetic tenant and real local API; creates one synthetic request. */
@RunWith(AndroidJUnit4::class)
class LiveLeaveConfiguredNamesQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val languages get() = (compose.activity.application as WorkPassApplication).languages
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private var previous: AppLanguage? = null
    private fun tag(value: String) = compose.onNodeWithTag(value)
    @After fun restore() { previous?.let { lang -> compose.activityRule.scenario.onActivity { languages.select(lang, it) } } }

    @Test fun employeeSeesConfiguredNamesAndCompletesIndependentApproval() {
        previous = languages.currentState().selected
        compose.activityRule.scenario.onActivity { languages.select(AppLanguage.CHINESE, it) }
        compose.waitUntil(20_000) { languages.currentState().effective == AppLanguage.CHINESE }
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
        if (model.tenantLogin.state.value.selected != null) tag("login-change-company").performScrollTo().performClick()
        tag("login-company-search").performTextReplacement("JOURNEY2026")
        compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
        assertFalse(model.tenantLogin.state.value.searchFailed)
        tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
        tag("login-employee-number").performTextReplacement(qa.arg("workerNumber"))
        tag("login-password").performTextReplacement(qa.arg("password"))
        tag("login-password").performImeAction()
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot != null || model.state.value.error != null) }
        assertNull(model.state.value.error)
        compose.runOnIdle { model.newLeave() }
        compose.waitUntil(90_000) { !model.state.value.busy && (model.state.value.leaveDraft != null || model.state.value.error != null) }
        assertNull(model.state.value.error)
        assertEquals(qa.arg("policyId"), model.state.value.leaveDraft!!.policyId)
        compose.runOnIdle { val draft = model.state.value.leaveDraft!!; model.updateLeave(draft.copy(startOn = "2027-01-05", endOn = "2027-01-06", reason = "Synthetic preview")) }
        tag("leave-preview").performScrollTo().performClick()
        compose.waitUntil(90_000) { !model.state.value.busy && (model.state.value.leavePreview != null || model.state.value.error != null) }
        assertNull(model.state.value.error)
        val preview = model.state.value.leavePreview!!
        assertFalse(preview.canSubmit)
        assertEquals(480, preview.availableMinutes)
        assertEquals(1, preview.blockers.size)
        assertEquals("insufficient_balance", preview.blockerCodes.single().code)
        compose.onNodeWithText("演练年假").performScrollTo().assertIsDisplayed()
        compose.onNodeWithText("演练请假流程").performScrollTo().assertIsDisplayed()
        compose.onNodeWithText("默认审批路线").performScrollTo().assertIsDisplayed()
        compose.onNodeWithText("Default").assertDoesNotExist()
        compose.onNodeWithText("请假余额不足。").performScrollTo().assertIsDisplayed()
        tag("leave-submit").performScrollTo().assertIsNotEnabled()
        qa.screenshot("live-leave-translated-blocked")
        compose.runOnIdle { val draft = model.state.value.leaveDraft!!; model.updateLeave(draft.copy(startOn = "2027-01-05", endOn = "2027-01-05", reason = "Synthetic funded eligibility journey")) }
        tag("leave-submit").performScrollTo().assertIsNotEnabled()
        tag("leave-preview").performScrollTo().performClick()
        compose.waitUntil(90_000) { !model.state.value.busy && (model.state.value.leavePreview != null || model.state.value.error != null) }
        assertNull(model.state.value.error)
        val eligible = model.state.value.leavePreview!!
        assertEquals(480, eligible.availableMinutes)
        assertTrue(eligible.canSubmit)
        assertTrue(eligible.blockers.isEmpty())
        tag("leave-submit").performScrollTo().assertIsEnabled().performClick()
        compose.waitUntil(90_000) { model.entitlementController.state.value?.leave != null && model.entitlementController.state.value?.loading == false }
        val result = model.entitlementController.state.value!!
        assertNull(result.error)
        assertNull(result.pending)
        assertEquals("pending", result.leave!!.status)
        val requestId = result.leave!!.id
        qa.screenshot("live-leave-translated-submitted")
        assertNotEquals(qa.arg("workerNumber"), qa.arg("hrNumber"))
        compose.runOnIdle { model.signOut() }
        compose.waitUntil(90_000) { compose.onAllNodesWithTag("login-employee-number").fetchSemanticsNodes().isNotEmpty() }
        tag("login-employee-number").performTextReplacement(qa.arg("hrNumber"))
        tag("login-password").performTextReplacement(qa.arg("password")); tag("login-password").performImeAction()
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot != null || model.state.value.error != null) }
        assertNull(model.state.value.error)
        compose.runOnIdle { model.openLeaves("review") }
        compose.waitUntil(90_000) { !model.state.value.busy && model.state.value.leavePage.items.any { it.id == requestId } }
        assertTrue(model.state.value.leavePage.items.single { it.id == requestId }.canReview)
        compose.onNodeWithText("2027年1月5日").performScrollTo().assertIsDisplayed()
        tag("leave-approve-$requestId").performScrollTo().performClick()
        qa.node(R.string.leave_review_reason).performTextReplacement("Synthetic independent HR approval")
        qa.node(R.string.confirm).performClick()
        compose.waitUntil(90_000) { !model.state.value.busy && model.state.value.leavePage.items.any { it.id == requestId && it.status == "approved" } }
        assertNull(model.state.value.error)
        qa.screenshot("live-leave-translated-hr-approved")
        compose.runOnIdle { model.signOut() }
        compose.waitUntil(90_000) { compose.onAllNodesWithTag("login-employee-number").fetchSemanticsNodes().isNotEmpty() }
        tag("login-employee-number").performTextReplacement(qa.arg("workerNumber"))
        tag("login-password").performTextReplacement(qa.arg("password")); tag("login-password").performImeAction()
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot != null || model.state.value.error != null) }
        assertNull(model.state.value.error)
        compose.runOnIdle { model.openLeaves("mine") }
        compose.waitUntil(90_000) { !model.state.value.busy && model.state.value.leavePage.items.any { it.id == requestId && it.status == "approved" } }
        assertNull(model.state.value.error)
        compose.onNodeWithText("2027年1月5日").performScrollTo().assertIsDisplayed()
        qa.screenshot("live-leave-translated-worker-approved")
    }
}
