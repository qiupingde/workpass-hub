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
class LiveManagedLeaveApprovalQaTest {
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
 private fun signOut() { compose.runOnIdle { model.signOut() }; compose.waitUntil(90_000) { compose.onAllNodesWithTag("login-employee-number").fetchSemanticsNodes().isNotEmpty() } }
 private fun review(id:String, expectedStep:Int, reason:String) {
  compose.runOnIdle { model.openLeaves("review") };ready()
  compose.waitUntil(90_000) { model.state.value.leavePage.items.any { it.id == id } }
  val row=model.state.value.leavePage.items.single { it.id == id };assertEquals("pending",row.status);assertTrue(row.canReview);assertEquals(expectedStep,row.currentStep);assertEquals(2,row.stepCount)
  tag("leave-approve-$id").performScrollTo().performClick();qa.node(R.string.leave_review_reason).performTextReplacement(reason);qa.node(R.string.confirm).performClick();ready()
 }
 @Test fun employeeAndTwoDistinctApproversCompleteManagedLeave() {
  login("WK-1001");compose.runOnIdle { model.newLeave() };ready();assertEquals(true,model.state.value.leaveConfiguration?.managed)
  compose.runOnIdle { val d=model.state.value.leaveDraft!!;model.updateLeave(d.copy(startOn="2026-12-21",endOn="2026-12-21",reason="Synthetic two-stage mobile leave")) }
  tag("leave-preview").performScrollTo().performClick();ready()
  val preview=model.state.value.leavePreview!!;assertTrue(preview.canSubmit);assertEquals(2,preview.stages.size)
  tag("leave-submit").performScrollTo().assertIsEnabled().performClick()
  compose.waitUntil(90_000) { model.entitlementController.state.value?.leave != null || model.entitlementController.state.value?.error != null }
  val entitlement=model.entitlementController.state.value!!;assertNull(entitlement.error);val request=entitlement.leave!!;assertEquals("pending",request.status);assertEquals(1,request.currentStep);qa.screenshot("managed-employee-submitted")
  signOut();login("SUP-1001");review(request.id,1,"Synthetic supervisor approves")
  compose.waitUntil(90_000) { model.state.value.leavePage.items.any { it.id == request.id && it.currentStep == 2 } };qa.screenshot("managed-supervisor-step-completed")
  signOut();login("HR-1001");review(request.id,2,"Synthetic HR approves")
  compose.waitUntil(90_000) { model.state.value.leavePage.items.any { it.id == request.id && it.status == "approved" } };qa.screenshot("managed-hr-approved")
  signOut();login("WK-1001");compose.runOnIdle { model.openLeaves("mine") };ready()
  compose.waitUntil(90_000) { model.state.value.leavePage.items.any { it.id == request.id && it.status == "approved" } }
  val final=model.state.value.leavePage.items.single { it.id == request.id };assertEquals(2,final.stages.size);assertTrue(final.stages.all { it.status == "completed" });qa.screenshot("managed-employee-final")
 }
}
