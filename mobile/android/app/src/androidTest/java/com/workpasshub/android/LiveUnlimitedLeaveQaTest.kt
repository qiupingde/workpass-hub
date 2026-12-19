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
class LiveUnlimitedLeaveQaTest {
 @get:Rule val compose=createAndroidComposeRule<MainActivity>()
 private val qa by lazy { QaUi(compose) };private val model by lazy { compose.runOnIdle{ViewModelProvider(compose.activity)[WorkPassViewModel::class.java]} }
 private fun tag(s:String)=compose.onNodeWithTag(s)
 private fun ready(){compose.waitUntil(90_000){!model.state.value.loading&&!model.state.value.busy};assertNull(model.state.value.error)}
 private fun login(number:String){ready();if(model.tenantLogin.state.value.selected==null){tag("login-company-search").performTextReplacement("JOURNEY2026");compose.waitUntil(90_000){model.tenantLogin.state.value.searched||model.tenantLogin.state.value.searchFailed};assertFalse(model.tenantLogin.state.value.searchFailed);tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()};tag("login-employee-number").performTextReplacement(number);tag("login-password").performTextReplacement(qa.arg("password"));tag("login-password").performImeAction();compose.waitUntil(90_000){!model.state.value.loading&&!model.state.value.busy&&(model.state.value.boot!=null||model.state.value.error!=null)};ready()}
 private fun logout(){compose.runOnIdle{model.signOut()};compose.waitUntil(90_000){compose.onAllNodesWithTag("login-employee-number").fetchSemanticsNodes().isNotEmpty()}}
 @Test fun unlimitedPreviewSubmitAndIndependentSupervisorApprove(){
  assumeTrue(qa.args.getString("allowWrites") == "true")
  login(qa.arg("worker"));compose.runOnIdle{model.newLeave()};ready();val config=model.state.value.leaveConfiguration!!;assertTrue(config.managed)
  val policy=config.availablePolicies.single{it.id==qa.arg("policyId")};tag("leave-policy").performClick();compose.onNodeWithText(policy.definition.name).performClick()
  val date=qa.args.getString("leaveDate") ?: "2026-12-14"
  compose.runOnIdle{val d=model.state.value.leaveDraft!!;model.updateLeave(d.copy(startOn=date,endOn=date,reason="Synthetic unlimited leave Android final"))}
  tag("leave-preview").performScrollTo().performClick();ready();val preview=model.state.value.leavePreview!!;assertEquals("unlimited",preview.quotaMode);assertNull(preview.availableMinutes);assertTrue(preview.canSubmit)
  qa.node(R.string.leave_unlimited_quota).performScrollTo().assertIsDisplayed();qa.screenshot("unlimited-preview")
  tag("leave-submit").performScrollTo().assertIsEnabled().performClick();compose.waitUntil(90_000){model.entitlementController.state.value?.leave!=null||model.entitlementController.state.value?.error!=null};val ent=model.entitlementController.state.value!!;assertNull(ent.error);val row=ent.leave!!;assertEquals("pending",row.status);logout()
  login(qa.arg("supervisor"));compose.runOnIdle{model.openLeaves("review")};ready();compose.waitUntil(90_000){model.state.value.leavePage.items.any{it.id==row.id}};assertTrue(model.state.value.leavePage.items.single{it.id==row.id}.canReview)
  tag("leave-approve-${row.id}").performScrollTo().performClick();qa.node(R.string.leave_review_reason).performTextReplacement("Synthetic no-pay approval");qa.node(R.string.confirm).performClick();ready();compose.waitUntil(90_000){model.state.value.leavePage.items.any{it.id==row.id&&it.status=="approved"}};logout()
  login(qa.arg("worker"));compose.runOnIdle{model.openLeaves("mine")};ready();compose.runOnIdle{model.selectLeaveTab(LeaveTab.BALANCES)};ready();val b=model.state.value.leaveBalances!!.items.single{it.policyId==policy.id};assertEquals("unlimited",b.quotaMode);assertEquals(0,b.availableMinutes);compose.onNode(hasScrollToIndexAction()).performScrollToNode(hasTestTag("leave-balance-${policy.id}"));qa.node(R.string.leave_unlimited_quota).assertIsDisplayed();qa.screenshot("unlimited-approved-balance")
 }
}
