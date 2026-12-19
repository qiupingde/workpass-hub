package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.i18n.inlineText
import com.workpasshub.android.ui.WorkPassViewModel
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Isolated synthetic records and a real service; no biometric verification. */
@RunWith(AndroidJUnit4::class)
class LiveStaleAttendanceReviewQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private fun tag(name: String) = compose.onNodeWithTag(name)
    private fun idle() {
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && model.attendanceController.state.value?.loading != true }
        assertNull(model.state.value.error); assertNull(model.attendanceController.state.value?.error)
    }
    private fun login(number: String) {
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
        if (model.tenantLogin.state.value.selected == null) {
            tag("login-company-search").performTextReplacement("JOURNEY2026")
            compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
            assertFalse(model.tenantLogin.state.value.searchFailed)
            tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
        }
        tag("login-employee-number").performTextReplacement(number)
        tag("login-password").performTextReplacement(qa.arg("password")); tag("login-password").performImeAction()
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot != null || model.state.value.error != null) }; idle()
    }
    private fun openCorrection() {
        compose.runOnIdle { model.openAttendance() }; idle()
        compose.runOnIdle { model.attendanceController.selectTab(com.workpasshub.android.ui.AttendanceTab.CORRECTIONS) }; idle()
        compose.runOnIdle { model.attendanceController.correction(qa.arg("correctionId")) }; idle()
        tag("attendance-correction-detail").assertExists()
    }
    @Test fun scopedSupervisorRejectsStaleCorrectionAndEmployeeSeesResult() {
        assumeTrue(qa.args.getString("staleReviewSynthetic") == "true")
        login(qa.arg("supervisorNumber")); assertEquals("foreman", model.state.value.boot!!.membership!!.role)
        openCorrection()
        val correction = model.attendanceController.state.value!!.correction!!
        assertFalse(correction.canReview); assertEquals(true, correction.canReject); assertTrue(correction.blockedReasonCodes.contains("source_changed"))
        tag("attendance-correction-detail").performScrollToNode(hasText(inlineText(R.string.inline_source_or_policy_changed_refresh_and_evalu_25c496f8)))
        compose.onNodeWithText(inlineText(R.string.inline_source_or_policy_changed_refresh_and_evalu_25c496f8)).assertExists()
        tag("attendance-correction-detail").performScrollToNode(hasTestTag("attendance-review-reason"))
        tag("attendance-review-reason").performTextReplacement("Synthetic stale evidence needs a fresh request")
        compose.runOnIdle {
            val keyboard = compose.activity.getSystemService(android.content.Context.INPUT_METHOD_SERVICE) as android.view.inputmethod.InputMethodManager
            keyboard.hideSoftInputFromWindow(compose.activity.currentFocus?.windowToken, 0)
        }
        tag("attendance-approve").assertIsNotEnabled(); tag("attendance-reject").assertIsEnabled().performClick()
        compose.waitUntil(10_000) { compose.onAllNodesWithText(inlineText(R.string.inline_confirm_563fd5ab)).fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithText(inlineText(R.string.inline_confirm_563fd5ab)).performClick(); idle()
        assertEquals("rejected", model.attendanceController.state.value!!.correction!!.status)
        compose.runOnIdle { model.closeAttendance(); model.signOut() }
        compose.waitUntil(90_000) { compose.onAllNodesWithTag("login-employee-number").fetchSemanticsNodes().isNotEmpty() }
        login(qa.arg("employeeNumber")); openCorrection()
        val result = model.attendanceController.state.value!!.correction!!
        assertEquals("rejected", result.status); assertEquals("Synthetic stale evidence needs a fresh request", result.reviewReason)
        assertFalse(result.canReview); assertFalse(result.canReject ?: false)
    }
}
