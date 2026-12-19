package com.workpasshub.android
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.ui.WorkPassViewModel
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
@RunWith(AndroidJUnit4::class)
class LiveLeaveEmploymentWarningQaTest {
 @get:Rule val compose=createAndroidComposeRule<MainActivity>()
 private val qa by lazy { QaUi(compose) }
 private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
 private fun tag(s:String)=compose.onNodeWithTag(s)
 @Test fun retryWarningAcknowledgementAndSubmit() {
  compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
  if(model.tenantLogin.state.value.selected!=null) tag("login-change-company").performScrollTo().performClick()
  tag("login-company-search").performTextReplacement(qa.arg("companyCode"))
  compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }; assertFalse(model.tenantLogin.state.value.searchFailed)
  tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
  tag("login-employee-number").performTextReplacement(qa.arg("employeeNumber"));tag("login-password").performTextReplacement(qa.arg("password"));tag("login-password").performImeAction()
  compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot!=null || model.state.value.error!=null) }; assertNull(model.state.value.error)
  compose.runOnIdle { model.newLeave() }; compose.waitUntil(90_000) { model.state.value.leaveDraft != null && !model.state.value.busy }
  assertEquals(false,model.state.value.leaveConfiguration?.managed)
  compose.runOnIdle { val d=model.state.value.leaveDraft!!; model.updateLeave(d.copy(startOn="2026-12-15",endOn="2026-12-15",reason="Synthetic warning acceptance")) }
  compose.waitUntil(90_000) { model.state.value.legacyEmploymentPreviewUnavailable }
  tag("leave-submit").performScrollTo().assertIsNotEnabled(); qa.screenshot("warning-retry-disabled")
  qa.node(R.string.leave_employment_warning_retry).performScrollTo().performClick()
  compose.waitUntil(90_000) { model.state.value.leavePreview?.employmentEndConflict == true && model.state.value.leavePreviewFor == model.state.value.leaveDraft }
  tag("leave-employment-warning").performScrollTo().assertIsDisplayed();tag("leave-submit").performScrollTo().assertIsNotEnabled()
  tag("leave-employment-ack").performScrollTo().performClick();tag("leave-submit").performScrollTo().assertIsEnabled();qa.screenshot("warning-acknowledged")
  tag("leave-submit").performClick();compose.waitUntil(90_000) { !model.state.value.busy && (model.state.value.leaveDraft == null || model.state.value.error != null) }
  assertNull("Submission error",model.state.value.error);assertNull(model.state.value.leaveDraft)
  qa.screenshot("warning-submitted")
 }
}
