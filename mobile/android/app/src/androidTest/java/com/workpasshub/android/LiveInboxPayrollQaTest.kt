package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import android.graphics.Bitmap
import java.io.File
import com.workpasshub.android.ui.Destination
import com.workpasshub.android.ui.WorkPassViewModel
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class LiveInboxPayrollQaTest {
 @get:Rule val compose=createAndroidComposeRule<MainActivity>()
 private val qa by lazy { QaUi(compose) }
 private val model get()=compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] }
 private fun tag(s:String)=compose.onNodeWithTag(s)
 private fun idle()=compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
 private fun screenshot(name:String) { InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot().let { b -> File(compose.activity.getExternalFilesDir(null),name).outputStream().use { b.compress(Bitmap.CompressFormat.PNG,100,it) }; b.recycle() } }
 private fun login(employee:String,password:String) {
  tag("login-employee-number").performTextReplacement(employee);tag("login-password").performTextReplacement(password);tag("login-password").performImeAction()
  compose.waitUntil(90_000) { !model.state.value.busy && !model.state.value.loading && (model.state.value.boot != null || model.state.value.error != null) }
  assertNull(model.state.value.error)
 }
 @Test fun financeOpensExactUnpaidWindowAndEmployeeDoesNotReceiveIt() {
  idle();if(model.tenantLogin.state.value.selected!=null)tag("login-change-company").performScrollTo().performClick()
  tag("login-company-search").performTextReplacement(qa.arg("companySearch"));compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
  assertFalse(model.tenantLogin.state.value.searchFailed);tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
  login(qa.arg("employeeNumber"),qa.arg("password")); assertEquals("finance",model.state.value.boot!!.membership!!.role)
  val active=model;compose.runOnIdle { active.navigate(Destination.INBOX) }
  compose.waitUntil(90_000) { !model.state.value.loading && (model.state.value.inboxPage.items.isNotEmpty() || model.state.value.error != null) }
  assertNull(model.state.value.error)
  val item=model.state.value.inboxPage.items.single { it.kind=="payroll" && it.sourceId==qa.arg("payrollId") }
  assertEquals("payroll_window",item.sourceType);assertEquals("2030-10",item.data["period"]!!.jsonPrimitive.content)
  tag("inbox-payroll-${item.id}").performScrollTo().assertIsDisplayed(); screenshot("qa-inbox-payroll.png")
  tag("inbox-payroll-${item.id}").performClick()
  compose.waitUntil(90_000) { model.payrollController.state.value?.detail != null || model.payrollController.state.value?.error != null }
  val detail=model.payrollController.state.value!!;assertNull(detail.error);assertEquals(qa.arg("payrollId"),detail.detail!!.id)
  assertEquals("management",detail.scope);assertEquals("2030-10",detail.month);tag("payroll-detail").assertIsDisplayed(); screenshot("qa-inbox-payroll-detail.png")
  compose.runOnIdle { active.signOut() };idle()
  login(qa.arg("otherNumber"),qa.arg("otherPassword"));assertEquals("employee",model.state.value.boot!!.membership!!.role)
  compose.runOnIdle { active.navigate(Destination.INBOX) };idle()
  assertNull(model.state.value.error);assertFalse(model.state.value.inboxPage.items.any { it.kind=="payroll" && it.sourceId==qa.arg("payrollId") })
 }
}
