package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.data.WorkPassApi
import com.workpasshub.android.ui.WorkPassViewModel
import com.workpasshub.android.ui.Destination
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.time.LocalDate

/** Synthetic loopback service and test-only roster gate; never production. */
@RunWith(AndroidJUnit4::class)
class LiveCrossYearRosterQaTest {
 @get:Rule val compose=createAndroidComposeRule<MainActivity>()
 private val qa by lazy { QaUi(compose) }
 private val model get()=compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] }
 private fun tag(value:String)=compose.onNodeWithTag(value)
 private fun api()=WorkPassApi((compose.activity.application as WorkPassApplication).sessionStore,BuildConfig.DEFAULT_SERVER_URL,true)
 private fun idle()=compose.waitUntil(90000){!model.state.value.loading&&!model.state.value.busy}
 private fun login(number:String) {
  idle(); if(model.tenantLogin.state.value.selected!=null)tag("login-change-company").performScrollTo().performClick()
  tag("login-company-search").performTextReplacement("JOURNEY2026")
  compose.waitUntil(90000){model.tenantLogin.state.value.searched||model.tenantLogin.state.value.searchFailed};assertFalse(model.tenantLogin.state.value.searchFailed)
  tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick();tag("login-employee-number").performTextReplacement(number);tag("login-password").performTextReplacement(qa.arg("password"));tag("login-password").performImeAction()
  compose.waitUntil(90000){!model.state.value.loading&&!model.state.value.busy&&(model.state.value.boot!=null||model.state.value.error!=null)};assertNull(model.state.value.error);assertNotNull(model.state.value.boot)
 }
 private fun logout() { val active=model; compose.runOnIdle{active.signOut()};compose.waitUntil(90000){!model.state.value.busy&&!model.state.value.loading&&model.state.value.boot==null} }
 private fun open(scope:String) { val active=model; compose.runOnIdle{active.openLeaves(scope)};idle();assertNull(model.state.value.error) }
 @Test fun crossYearPreviewSubmitIndependentApprovalAndRevocation() {
  val company=qa.arg("companyId"); val date=LocalDate.parse(qa.arg("date")); val reason="Synthetic API26 cross-year roster leave"
  login(qa.arg("workerNumber"))
  open("mine")
  assertTrue(model.state.value.leaveCapabilities?.rosterSubmit==true)
  qa.node(R.string.leave_new).performScrollTo().performClick();idle()
  tag("leave-start").performScrollTo().performClick();qa.selectDate(date)
  qa.node(R.string.leave_reason).performScrollTo().performTextReplacement(reason)
  tag("leave-preview").performScrollTo().performClick();idle()
  assertEquals(450,model.state.value.leavePreview?.durationMinutes);assertEquals("roster",model.state.value.leavePreview?.calculationMode);assertTrue(model.state.value.leavePreview!!.segments.any{it.date==date.plusDays(1).toString() && it.businessDate==date.toString()})
  val breakdown=model.state.value.leavePreview!!.yearBreakdown!!
  assertEquals(listOf(date.year,date.plusYears(1).year),breakdown.map{it.year});assertEquals(listOf(90,360),breakdown.map{it.chargeMinutes});assertEquals(listOf(900,900),breakdown.map{it.availableMinutes})
  qa.node(R.string.inline_daily_calculation_e82649b7).performScrollTo().performClick()
  compose.onNodeWithText(qa.text(R.string.leave_roster_display_0)).assertExists();qa.screenshot("roster-e2e-preview")
  tag("leave-submit").performScrollTo().assertIsEnabled().performClick()
  compose.waitUntil(90000){model.state.value.error!=null || (model.entitlementController.state.value?.loading==false && (model.entitlementController.state.value?.leave!=null || model.entitlementController.state.value?.error!=null || model.entitlementController.state.value?.message!=null))}
  assertNull("view model submit error",model.state.value.error)
  assertNull("submit error="+model.entitlementController.state.value?.error+" pending="+(model.entitlementController.state.value?.pending!=null),model.entitlementController.state.value?.error);val leaveId=model.entitlementController.state.value!!.leave!!.id
  val pending=runBlocking{api().leaves(company,"mine",rosterV2=true).items.single{it.id==leaveId}};assertEquals("pending",pending.status);assertEquals(450,pending.durationMinutes)
  logout();login(qa.arg("hrNumber"));open("review")
  compose.waitUntil(90000){model.state.value.leavePage.items.any{it.id==leaveId}}
  tag("leave-approve-$leaveId").performScrollTo().performClick();qa.node(R.string.leave_review_reason).performTextReplacement("Synthetic HR approval");qa.node(R.string.confirm).performClick();idle();assertNull(model.state.value.error)
  assertEquals("approved",runBlocking{api().leaves(company,"review",rosterV2=true).items.single{it.id==leaveId}}.status)
  logout();login(qa.arg("workerNumber"));open("mine")
  compose.waitUntil(90000){model.state.value.leavePage.items.any{it.id==leaveId}}
  tag("leave-revocation-$leaveId").performScrollTo().performClick();compose.waitUntil(90000){model.entitlementController.state.value?.leave?.id==leaveId&&model.entitlementController.state.value?.loading==false}
  tag("entitlement-request-revocation").performScrollTo().performClick();tag("entitlement-action-reason").performTextReplacement("Synthetic return");tag("entitlement-action-confirm").performClick()
  compose.waitUntil(90000){model.entitlementController.state.value?.revocation!=null&&model.entitlementController.state.value?.loading==false};assertNull(model.entitlementController.state.value?.error)
  val revocationId=model.entitlementController.state.value!!.revocation!!.id;assertEquals("pending",model.entitlementController.state.value!!.revocation!!.status);qa.screenshot("roster-e2e-revocation")
  logout();login(qa.arg("hrNumber"));val active=model;compose.runOnIdle{active.entitlementController.revocation(revocationId)}
  compose.waitUntil(90000){model.entitlementController.state.value?.revocation?.id==revocationId&&model.entitlementController.state.value?.loading==false}
  assertNull(model.entitlementController.state.value?.error);assertTrue(model.entitlementController.state.value!!.rosterCapability!!.rosterRevocationReview)
  tag("entitlement-revocation-approve").performScrollTo().performClick();tag("entitlement-action-reason").performTextReplacement("Synthetic HR return approval");tag("entitlement-action-confirm").performClick()
  compose.waitUntil(90000){model.entitlementController.state.value?.revocation?.status=="approved"&&model.entitlementController.state.value?.loading==false};assertNull(model.entitlementController.state.value?.error)
 }
}
