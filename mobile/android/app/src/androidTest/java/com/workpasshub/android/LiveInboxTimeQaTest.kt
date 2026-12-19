package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.ui.Destination
import com.workpasshub.android.ui.WorkPassViewModel
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class LiveInboxTimeQaTest {
 @get:Rule val compose=createAndroidComposeRule<MainActivity>()
 private val qa by lazy { QaUi(compose) }
 private val model get()=compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] }
 private fun tag(s:String)=compose.onNodeWithTag(s)
 private fun idle()=compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
 private fun login(employee:String,password:String) {
  tag("login-employee-number").performTextReplacement(employee);tag("login-password").performTextReplacement(password);tag("login-password").performImeAction()
  compose.waitUntil(90_000) { !model.state.value.busy && !model.state.value.loading && (model.state.value.boot != null || model.state.value.error != null) };assertNull(model.state.value.error)
 }
 @Test fun reviewerOpensAndApprovesExactInboxTimesheet() {
  idle();if(model.tenantLogin.state.value.selected!=null)tag("login-change-company").performScrollTo().performClick()
  tag("login-company-search").performTextReplacement(qa.arg("companySearch"));compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
  assertFalse(model.tenantLogin.state.value.searchFailed);tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
  login(qa.arg("employeeNumber"),qa.arg("password"));assertEquals("admin",model.state.value.boot!!.membership!!.role)
  val active=model;compose.runOnIdle { active.navigate(Destination.INBOX) }
  compose.waitUntil(90_000) { !model.state.value.loading && (model.state.value.inboxPage.items.isNotEmpty() || model.state.value.error != null) };assertNull(model.state.value.error)
  val item=model.state.value.inboxPage.items.single { it.kind=="time" && it.sourceId==qa.arg("timesheetId") }
  tag("inbox-time-${item.id}").performScrollTo().performClick()
  compose.waitUntil(90_000) { !model.state.value.loading && (model.state.value.timePage.items.isNotEmpty() || model.state.value.error != null) }
  assertNull(model.state.value.error);assertEquals(qa.arg("timesheetId"),model.state.value.timeRequestId)
  assertEquals("submitted",model.state.value.timePage.items.single().status)
  tag("time-list").performScrollToNode(hasTestTag("time-approve-${qa.arg("timesheetId")}"));tag("time-approve-${qa.arg("timesheetId")}").assertIsDisplayed().performClick()
  compose.onNodeWithText(compose.activity.getString(R.string.ok)).performClick()
  compose.waitUntil(90_000) { model.state.value.timePage.items.singleOrNull()?.status=="approved" || model.state.value.error!=null }
  assertNull(model.state.value.error); assertEquals("approved",model.state.value.timePage.items.single().status)
  tag("time-return-list").performScrollTo().performClick();idle();assertNull(model.state.value.timeRequestId)
  compose.runOnIdle { active.signOut() };idle(); login(qa.arg("otherNumber"),qa.arg("otherPassword"));assertEquals("employee",model.state.value.boot!!.membership!!.role)
  compose.runOnIdle { active.navigate(Destination.INBOX) };idle()
  assertNull(model.state.value.error);assertFalse(model.state.value.inboxPage.items.any { it.kind=="time" && it.sourceId==qa.arg("timesheetId") })
 }
}
