package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.i18n.AppLanguage
import com.workpasshub.android.ui.WorkPassViewModel
import java.time.LocalDate
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Isolated synthetic tenant: the normal final approval must preserve paid payroll. */
@RunWith(AndroidJUnit4::class)
class LiveLeavePayrollApprovalQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private fun tag(value: String) = compose.onNodeWithTag(value)
    private fun ready() { compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }; assertNull(model.state.value.error) }

    private fun login(number: String) {
        if (model.tenantLogin.state.value.selected == null) {
            tag("login-company-search").performTextReplacement(qa.arg("companyCode"))
            compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
            assertFalse(model.tenantLogin.state.value.searchFailed)
            tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
        }
        tag("login-employee-number").performTextReplacement(number)
        tag("login-password").performTextReplacement(qa.arg("password")); tag("login-password").performImeAction()
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot != null || model.state.value.error != null) }
        ready()
    }

    @Test fun employeeSubmitsAndReviewerCannotOrdinarilyApproveProtectedLeave() {
        val languages = (compose.activity.application as WorkPassApplication).languages
        compose.activityRule.scenario.onActivity { languages.select(AppLanguage.ENGLISH, it) }
        compose.waitUntil(90_000) { languages.currentState().effective == AppLanguage.ENGLISH && !model.state.value.loading && !model.state.value.busy }
        login(qa.arg("employeeNumber")); qa.nav("leave")
        compose.runOnIdle { model.newLeave() }; ready()
        tag("leave-start").performScrollTo().performClick(); qa.selectDate(LocalDate.parse("2030-09-10"))
        tag("leave-end").performScrollTo().performClick(); qa.selectDate(LocalDate.parse("2030-09-10"))
        qa.node(R.string.leave_reason).performScrollTo().performTextReplacement("Synthetic payroll protected application")
        tag("leave-preview").performScrollTo().performClick(); ready()
        assertTrue(model.state.value.leavePreview!!.payrollProtected)
        compose.onNodeWithText("These dates overlap approved payroll. Contact HR or payroll before final approval.").performScrollTo().assertIsDisplayed()
        tag("leave-submit").performScrollTo().assertIsEnabled().performClick()
        compose.waitUntil(90_000) { model.entitlementController.state.value?.leave != null || model.entitlementController.state.value?.error != null }
        val outcome = model.entitlementController.state.value!!
        assertNull(outcome.error); val request = outcome.leave!!; assertEquals("pending", request.status)
        compose.runOnIdle { model.signOut() }
        compose.waitUntil(90_000) { compose.onAllNodesWithTag("login-employee-number").fetchSemanticsNodes().isNotEmpty() }
        login(qa.arg("reviewerNumber"))
        compose.runOnIdle { model.openLeaves("review") }; ready()
        compose.waitUntil(90_000) { model.state.value.leavePage.items.any { it.id == request.id } }
        assertTrue(model.state.value.leavePage.items.single { it.id == request.id }.canReview)
        tag("leave-approve-${request.id}").performScrollTo().performClick()
        qa.node(R.string.leave_review_reason).performTextReplacement("Synthetic reviewer attempt")
        qa.node(R.string.confirm).performClick()
        compose.waitUntil(90_000) { !model.state.value.busy && model.state.value.error != null }
        assertEquals("Approved payroll must be resolved before approving or revoking leave in its adopted dates.", model.state.value.error)
    }
}
