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

/** Real HTTP to a synthetic company: employee submits; a separate foreman reviews. */
@RunWith(AndroidJUnit4::class)
class LiveLeaveWorkerSupervisorQaTest {
 @get:Rule val compose=createAndroidComposeRule<MainActivity>()
 private val qa by lazy { QaUi(compose) }
 private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
 private fun tag(name:String)=compose.onNodeWithTag(name)
 private fun ready() { compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }; assertNull("Operation error",model.state.value.error) }
 private fun login(number:String) {
  compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
  if(model.tenantLogin.state.value.selected == null) {
   tag("login-company-search").performTextReplacement("JOURNEY2026")
   compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
   assertFalse(model.tenantLogin.state.value.searchFailed)
   tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
  }
  tag("login-employee-number").performTextReplacement(number)
  tag("login-password").performTextReplacement(qa.arg("password"));tag("login-password").performImeAction()
  compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot != null || model.state.value.error != null) };ready()
  assertEquals(qa.arg("companyId"),model.state.value.boot?.company?.id)
 }
 @Test fun employeeSubmitThenIndependentSupervisorApproves() {
  login("WK-1001")
  compose.runOnIdle { model.newLeave() };ready()
  assertEquals(false,model.state.value.leaveConfiguration?.managed)
  // Rerunnable: the fixed 2026-12-18 / fixed reason collided with the request an earlier run already
  // approved (overlap error) and made single{} ambiguous. run-live.mjs supplies a fresh leaveDate.
  val date=qa.args.getString("leaveDate") ?: "2026-12-18"; val reason="Synthetic employee supervisor journey fourth ${System.currentTimeMillis()}"
  compose.runOnIdle { val d=model.state.value.leaveDraft!!;model.updateLeave(d.copy(startOn=date,endOn=date,reason=reason)) }
  compose.waitUntil(90_000) { model.state.value.leavePreviewFor == model.state.value.leaveDraft && model.state.value.leavePreview != null }
  tag("leave-submit").performScrollTo().assertIsEnabled().performClick();ready()
  compose.waitUntil(90_000) { model.state.value.leavePage.items.any { it.reason == reason } }
  val row=model.state.value.leavePage.items.single { it.reason == reason };assertEquals("pending",row.status);qa.screenshot("leave-journey-employee-pending")
  compose.runOnIdle { model.signOut() }
  compose.waitUntil(90_000) { compose.onAllNodesWithTag("login-employee-number").fetchSemanticsNodes().isNotEmpty() }; login("SUP-1001")
  compose.runOnIdle { model.openLeaves("review") };ready()
  compose.waitUntil(90_000) { model.state.value.leavePage.items.any { it.id == row.id } }
  val review=model.state.value.leavePage.items.single { it.id == row.id };assertTrue(review.canReview);assertEquals("pending",review.status)
  tag("leave-approve-${row.id}").performScrollTo().performClick();qa.node(R.string.leave_review_reason).performTextReplacement("Synthetic supervisor approval");qa.node(R.string.confirm).performClick();ready()
  compose.waitUntil(90_000) { model.state.value.leavePage.items.any { it.id == row.id && it.status == "approved" } }
  qa.screenshot("leave-journey-supervisor-approved")
 }
}
