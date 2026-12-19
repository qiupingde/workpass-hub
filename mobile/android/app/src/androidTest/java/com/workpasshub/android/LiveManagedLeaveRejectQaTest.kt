package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.ui.WorkPassViewModel
import org.junit.Assert.*
import kotlinx.coroutines.runBlocking
import java.time.LocalDate
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Real HTTP to a synthetic company: employee submits; a separate foreman reviews. */
@RunWith(AndroidJUnit4::class)
class LiveManagedLeaveRejectQaTest {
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
 @Test fun nativeInputsAndSupervisorRejectionReleaseBalance() {
  login("WK-1001")
  val before=runBlocking { qa.api().leaveBalances(qa.arg("companyId"),2026).items.single { it.policyId==qa.arg("policyId") } }
  qa.nav("leave"); qa.node(R.string.leave_new).performScrollTo().performClick();ready()
  assertEquals(true,model.state.value.leaveConfiguration?.managed)
  tag("leave-start").performScrollTo().performClick();qa.selectDate(LocalDate.parse("2026-12-24"))
  tag("leave-end").performScrollTo().performClick();qa.selectDate(LocalDate.parse("2026-12-24"))
  qa.node(R.string.leave_reason).performScrollTo().performTextReplacement("Synthetic native rejection flow")
  androidx.test.espresso.Espresso.closeSoftKeyboard()
  tag("leave-preview").performScrollTo().performClick();ready();assertEquals(2,model.state.value.leavePreview!!.stages.size)
  tag("leave-submit").performScrollTo().assertIsEnabled().performClick()
  compose.waitUntil(90_000) { model.entitlementController.state.value?.leave != null || model.entitlementController.state.value?.error != null }
  val es=model.entitlementController.state.value!!;assertNull(es.error);val request=es.leave!!;assertEquals("pending",request.status);qa.screenshot("reject-employee-submitted")
  val reserved=runBlocking { qa.api().leaveBalances(qa.arg("companyId"),2026).items.single { it.policyId==qa.arg("policyId") } }
  assertEquals(before.reservedMinutes+480,reserved.reservedMinutes)
  signOut();login("HR-1001");qa.nav("leave");qa.node(R.string.leave_review).performClick();ready()
  val later=model.state.value.leavePage.items.find { it.id==request.id };assertTrue(later==null || !later.canReview)
  tag("leave-approve-${request.id}").assertDoesNotExist();qa.screenshot("reject-later-approver-no-action")
  signOut();login("SUP-1001");qa.nav("leave");qa.node(R.string.leave_review).performClick();ready()
  compose.waitUntil(90_000) { model.state.value.leavePage.items.any { it.id==request.id && it.canReview } }
  tag("leave-reject-${request.id}").performScrollTo().performClick();qa.node(R.string.leave_review_reason).performTextReplacement("Synthetic coverage unavailable");qa.node(R.string.confirm).performClick();ready()
  compose.waitUntil(90_000) { model.state.value.leavePage.items.any { it.id==request.id && it.status=="rejected" } };qa.screenshot("reject-supervisor-done")
  signOut();login("WK-1001");qa.nav("leave");ready()
  compose.waitUntil(90_000) { model.state.value.leavePage.items.any { it.id==request.id && it.status=="rejected" } }
  val row=model.state.value.leavePage.items.single { it.id==request.id };assertEquals("Synthetic coverage unavailable",row.reviewReason)
  val after=runBlocking { qa.api().leaveBalances(qa.arg("companyId"),2026).items.single { it.policyId==qa.arg("policyId") } }
  assertEquals(before.reservedMinutes,after.reservedMinutes);assertEquals(before.usedMinutes,after.usedMinutes);assertEquals(before.availableMinutes,after.availableMinutes)
  qa.screenshot("reject-employee-result")
 }
}
