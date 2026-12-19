package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.data.ApiException
import com.workpasshub.android.data.WorkPassApi
import com.workpasshub.android.ui.Destination
import com.workpasshub.android.ui.WorkPassViewModel
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.net.HttpURLConnection
import java.net.URL

@RunWith(AndroidJUnit4::class)
class LiveInboxTimeIsolationQaTest {
 @get:Rule val compose=createAndroidComposeRule<MainActivity>()
 private val qa by lazy { QaUi(compose) }
 private val model get()=compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] }
 private fun tag(s:String)=compose.onNodeWithTag(s)
 private fun idle()=compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
 private fun select(search:String,id:String) {
  if(model.tenantLogin.state.value.selected!=null)tag("login-change-company").performScrollTo().performClick()
  tag("login-company-search").performTextReplacement(search)
  compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
  assertFalse(model.tenantLogin.state.value.searchFailed);tag("login-company-$id").performScrollTo().performClick()
 }
 private fun login(employee:String,password:String) {
  tag("login-employee-number").performTextReplacement(employee);tag("login-password").performTextReplacement(password);tag("login-password").performImeAction()
  compose.waitUntil(90_000) { !model.state.value.busy && !model.state.value.loading && (model.state.value.boot != null || model.state.value.error != null) };assertNull(model.state.value.error)
 }
 private fun denyExact(company:String,id:String) {
  val app=compose.activity.application as WorkPassApplication
  val api=WorkPassApi(app.sessionStore,BuildConfig.DEFAULT_SERVER_URL,true)
  val result=runCatching { runBlocking { api.conflictTimesheet(company,id) } }
  if(result.isSuccess) assertNull("Exact read must not reveal the target",result.getOrNull())
  else { val error=result.exceptionOrNull();assertTrue("Unexpected failure type: ${error?.javaClass?.simpleName}",error is ApiException);assertTrue("Unexpected status",(error as ApiException).status in listOf(403,404)) }
 }
 @Test fun pendingTimesheetIsolationAndFailedRefreshClearsData() {
  idle();select(qa.arg("companySearch"),qa.arg("companyId"));login(qa.arg("adminNumber"),qa.arg("adminPassword"));assertEquals("admin",model.state.value.boot!!.membership!!.role)
  val active=model;compose.runOnIdle { active.navigate(Destination.INBOX) }
  compose.waitUntil(90_000) { !model.state.value.loading && (model.state.value.inboxPage.items.isNotEmpty() || model.state.value.error != null) };assertNull(model.state.value.error)
  val item=model.state.value.inboxPage.items.single { it.kind=="time" && it.sourceId==qa.arg("timesheetId") }
  tag("inbox-time-${item.id}").performScrollTo().performClick();compose.waitUntil(90_000) { !model.state.value.loading && (model.state.value.timePage.items.isNotEmpty() || model.state.value.error != null) }
  assertEquals("submitted",model.state.value.timePage.items.single().status)
  val control=URL(BuildConfig.DEFAULT_SERVER_URL+"/__qa/arm").openConnection() as HttpURLConnection
  control.connectTimeout=5000;control.readTimeout=5000;assertEquals(204,control.responseCode);control.disconnect()
  compose.runOnIdle { active.refresh() };compose.waitUntil(90_000) { !model.state.value.loading && model.state.value.error!=null }
  assertTrue("A failed refresh must clear previously visible confidential details",model.state.value.timePage.items.isEmpty())
  tag("time-${qa.arg("timesheetId")}").assertDoesNotExist();compose.runOnIdle { active.dismissError() }
  compose.runOnIdle { active.signOut() };idle();login(qa.arg("sameNumber"),qa.arg("samePassword"));assertEquals("employee",model.state.value.boot!!.membership!!.role)
  compose.runOnIdle { active.navigate(Destination.INBOX) };idle();assertNull(model.state.value.error)
  assertFalse(model.state.value.inboxPage.items.any { it.kind=="time" && it.sourceId==qa.arg("timesheetId") });denyExact(qa.arg("companyId"),qa.arg("timesheetId"))
  compose.runOnIdle { active.signOut() };idle();select("ISOLATION-QA",qa.arg("foreignCompanyId"));login(qa.arg("foreignNumber"),qa.arg("foreignPassword"))
  compose.runOnIdle { active.navigate(Destination.INBOX) };idle();assertNull(model.state.value.error)
  assertFalse(model.state.value.inboxPage.items.any { it.kind=="time" && it.sourceId==qa.arg("timesheetId") });denyExact(qa.arg("companyId"),qa.arg("timesheetId"))
 }
}
