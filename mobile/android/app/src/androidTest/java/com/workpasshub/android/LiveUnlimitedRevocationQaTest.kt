package com.workpasshub.android
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.ui.WorkPassViewModel
import com.workpasshub.android.ui.LeaveTab
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
@RunWith(AndroidJUnit4::class)
class LiveUnlimitedRevocationQaTest {
 @get:Rule val compose=createAndroidComposeRule<MainActivity>()
 private val qa by lazy { QaUi(compose) };private val model by lazy { compose.runOnIdle{ViewModelProvider(compose.activity)[WorkPassViewModel::class.java]} };private val c get()=model.entitlementController
 private fun tag(s:String)=compose.onNodeWithTag(s)
 private fun ready(){compose.waitUntil(90_000){!model.state.value.loading&&!model.state.value.busy};assertNull(model.state.value.error)}
 private fun entReady(){compose.waitUntil(90_000){c.state.value!=null&&!c.state.value!!.loading};assertNull(c.state.value!!.error)}
 private fun login(number:String){ready();if(model.tenantLogin.state.value.selected==null){tag("login-company-search").performTextReplacement("JOURNEY2026");compose.waitUntil(90_000){model.tenantLogin.state.value.searched||model.tenantLogin.state.value.searchFailed};assertFalse(model.tenantLogin.state.value.searchFailed);tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()};tag("login-employee-number").performTextReplacement(number);tag("login-password").performTextReplacement(qa.arg("password"));tag("login-password").performImeAction();compose.waitUntil(90_000){!model.state.value.loading&&!model.state.value.busy&&(model.state.value.boot!=null||model.state.value.error!=null)};ready()}
 private fun logout(){compose.runOnIdle{model.signOut()};compose.waitUntil(90_000){compose.onAllNodesWithTag("login-employee-number").fetchSemanticsNodes().isNotEmpty()}}
 private fun click(name:String){tag("entitlement-screen").performScrollToNode(hasTestTag(name));tag(name).performClick();entReady()}
 private fun confirm(action:String){click(action);tag("entitlement-action-reason").performTextReplacement("Synthetic whole leave revocation");tag("entitlement-action-confirm").performClick();entReady()}
 @Test fun employeeRequestsAndHrApprovesUnlimitedRevocation(){
  assumeTrue(qa.args.getString("allowWrites") == "true")
  login(qa.arg("worker"));compose.runOnIdle{model.openLeaves("mine")};ready();compose.waitUntil(90_000){model.state.value.leavePage.items.any{it.reason=="Synthetic unlimited leave Android final"}}
  val original=model.state.value.leavePage.items.single{it.reason=="Synthetic unlimited leave Android final"};assertEquals("approved",original.status);assertTrue(original.canRequestRevocation)
  tag("leave-revocation-${original.id}").performScrollTo().performClick();entReady();assertEquals(original.id,c.state.value!!.leave!!.id)
  confirm("entitlement-request-revocation");val pending=c.state.value!!.revocation!!;assertEquals("pending",pending.status);assertEquals("unlimited",pending.quotaMode);qa.node(R.string.leave_unlimited_revocation_pending).performScrollTo().assertIsDisplayed();qa.screenshot("unlimited-revoke-pending")
  val revocationId=pending.id;logout();login(qa.arg("hr"));compose.runOnIdle{model.openEntitlements()};entReady();click("entitlement-revocations-review");click("entitlement-revocation-$revocationId");assertTrue(c.state.value!!.revocation!!.canReview);confirm("entitlement-revocation-approve")
  val approved=c.state.value!!.revocation!!;assertEquals("approved",approved.status);assertEquals("unlimited",approved.quotaMode);qa.node(R.string.leave_unlimited_revocation_approved).performScrollTo().assertIsDisplayed();qa.screenshot("unlimited-revoke-approved")
  logout();login(qa.arg("worker"));compose.runOnIdle{model.openLeaves("mine")};ready();compose.waitUntil(90_000){model.state.value.leavePage.items.any{it.id==original.id}};assertEquals("cancelled",model.state.value.leavePage.items.single{it.id==original.id}.status)
  compose.runOnIdle{model.selectLeaveTab(LeaveTab.BALANCES)};ready();val balance=model.state.value.leaveBalances!!.items.single{it.policyId==qa.arg("policyId")};assertEquals("unlimited",balance.quotaMode);assertEquals((qa.args.getString("expectedUsedMinutes") ?: "960").toInt(),balance.usedMinutes);assertEquals(0,balance.reservedMinutes);compose.onNode(hasScrollToIndexAction()).performScrollToNode(hasTestTag("leave-balance-${qa.arg("policyId")}"));qa.screenshot("unlimited-revoke-balance")
 }
}
