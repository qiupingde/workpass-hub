package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.workpasshub.android.ui.Destination
import com.workpasshub.android.ui.WorkPassViewModel
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import android.graphics.Bitmap
import java.io.File

/** Actual Android print UI over an isolated, authenticated synthetic published payroll. */
@RunWith(AndroidJUnit4::class)
class LiveEmployeePayslipPrintQaTest {
 @get:Rule val compose=createAndroidComposeRule<MainActivity>()
 private val qa by lazy { QaUi(compose) }
 private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
 private fun tag(s:String)=compose.onNodeWithTag(s)
 @Test fun publishedOwnStatementOpensSystemPrint() {
  assumeTrue(qa.args.getString("payslipPrintLive") == "true")
  compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
  if(model.tenantLogin.state.value.selected!=null)tag("login-change-company").performScrollTo().performClick()
  tag("login-company-search").performTextReplacement(qa.arg("companySearch"))
  compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed };assertFalse(model.tenantLogin.state.value.searchFailed)
  tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
  tag("login-employee-number").performTextReplacement(qa.arg("employeeNumber"));tag("login-password").performTextReplacement(qa.arg("password"));tag("login-password").performImeAction()
  compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot!=null || model.state.value.error!=null) };assertNull(model.state.value.error)
  compose.runOnIdle { model.navigate(Destination.PAYROLL) }
  compose.waitUntil(90_000) { model.payrollController.state.value?.configuration != null && model.payrollController.state.value?.loading != true }
  compose.runOnIdle { model.payrollController.openExact(qa.args.getString("postingMonth") ?: "2030-10","mine",qa.arg("payrollId")) }
  compose.waitUntil(90_000) { model.payrollController.state.value?.detail != null && model.payrollController.state.value?.loading != true }
  assertTrue(model.payrollController.state.value!!.detail!!.canPrintEmployeePayslip)
  tag("payroll-detail").performScrollToNode(hasTestTag("payroll-print"));tag("payroll-print").assertIsEnabled().performClick()
  val automation=InstrumentationRegistry.getInstrumentation().uiAutomation
  val deadline=System.currentTimeMillis()+60_000;var pkg:String?=null
  while(System.currentTimeMillis()<deadline){pkg=automation.rootInActiveWindow?.packageName?.toString();if(pkg=="com.android.printspooler")break;Thread.sleep(250)}
  if(pkg=="com.android.printspooler") Thread.sleep(3_000)
  automation.takeScreenshot()?.let { b -> File(compose.activity.getExternalFilesDir(null),"qa-payroll-system-print.png").outputStream().use { b.compress(Bitmap.CompressFormat.PNG,100,it) };b.recycle() }
  assertEquals("System print UI did not open", "com.android.printspooler",pkg)
  // Isolated QA may inspect the system document picker before the test exits.
  if (qa.args.getString("holdPrint") == "true") Thread.sleep(45_000)
 }
}
