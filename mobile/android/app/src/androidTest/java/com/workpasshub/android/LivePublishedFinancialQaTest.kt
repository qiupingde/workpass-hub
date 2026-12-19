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
import android.graphics.Bitmap
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File

@RunWith(AndroidJUnit4::class)
class LivePublishedFinancialQaTest {
 @get:Rule val compose=createAndroidComposeRule<MainActivity>()
 private val qa by lazy { QaUi(compose) }
 private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
 private fun tag(s:String)=compose.onNodeWithTag(s)
 @Test fun publishedSnapshotRendersFromAuthenticatedService() {
  compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
  if(model.tenantLogin.state.value.selected!=null)tag("login-change-company").performScrollTo().performClick()
  tag("login-company-search").performTextReplacement(qa.arg("companySearch"))
  compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed };assertFalse(model.tenantLogin.state.value.searchFailed)
  tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
  tag("login-employee-number").performTextReplacement(qa.arg("employeeNumber"));tag("login-password").performTextReplacement(qa.arg("password"));tag("login-password").performImeAction()
  compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot!=null || model.state.value.error!=null) };assertNull(model.state.value.error)
  compose.runOnIdle { model.navigate(Destination.PAYROLL) }
  compose.waitUntil(90_000) { model.payrollController.state.value?.configuration != null && model.payrollController.state.value?.loading != true }
  compose.runOnIdle { model.payrollController.openExact(qa.arg("period"),"mine",qa.arg("payrollId")) }
  compose.waitUntil(90_000) { (model.payrollController.state.value?.detail != null || model.payrollController.state.value?.error != null) && model.payrollController.state.value?.loading != true }
  if (qa.args.getString("expectDenied") == "yes") {
   val denied=model.payrollController.state.value!!
   assertNull(denied.detail); assertNotNull(denied.error)
   return
  }
  assertNull(model.payrollController.state.value!!.error)
  val d=model.payrollController.state.value!!.detail!!; assertEquals("unavailable",d.currentPayment.status)
  if (qa.arg("expectSnapshot") == "no") assertNull(d.publishedFinancialSnapshot) else {
   assertNotNull(d.publishedFinancialSnapshot); assertEquals(qa.arg("targetCents").toLong(), d.publishedFinancialSnapshot!!.targetNetCents)
   if (qa.arg("expectReversal") == "yes") assertTrue(d.publishedFinancialSnapshot!!.payments.any { it.kind == "payroll_reversal" })
  }
  tag("payroll-detail").performScrollToNode(hasTestTag("published-financial-snapshot"));tag("published-financial-snapshot").assertIsDisplayed()
  if (qa.arg("expectSnapshot") == "no") tag("published-financial-unavailable").assertIsDisplayed()
  if (qa.args.getString("expectSource") == "yes") {
   val sources=d.publishedFinancialSnapshot!!.sources; assertEquals(-6000L,sources.single().signedDeltaCents);assertTrue(sources.single().approvedAt > 0)
   tag("payroll-detail").performScrollToNode(hasTestTag("published-leave-correction"));tag("published-leave-correction").assertIsDisplayed()
   compose.onNodeWithText("SGD -60.00").assertExists();qa.screenshot("financial-leave-source")
  }
  InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot()?.let { b -> File(compose.activity.getExternalFilesDir(null),"qa-published-financial.png").outputStream().use { b.compress(Bitmap.CompressFormat.PNG,100,it) }; b.recycle() }
  if (qa.arg("expectHistorical") == "yes") {
   tag("payroll-detail").performScrollToNode(hasTestTag("payroll-more"));tag("payroll-more").performClick()
   tag("payroll-tab-allocations").performScrollTo().performClick()
   compose.waitUntil(90_000) { model.payrollController.state.value?.historicalAllocations != null || model.payrollController.state.value?.error != null }
   val s=model.payrollController.state.value!!; assertNull(s.error); assertEquals(10000L,s.historicalAllocations!!.items.single().amountCents)
   compose.waitForIdle()
   tag("payroll-detail").performScrollToNode(hasText("Historical allocations recorded at payroll approval; these are not current balances."))
   compose.onNodeWithText("Historical allocations recorded at payroll approval; these are not current balances.").assertIsDisplayed()
   compose.onAllNodesWithText("Frozen adopted deductions and current allocation state are separate. An installment number appears only when a real schedule exists.").assertCountEquals(0)
   tag("payroll-detail").performScrollToNode(hasText("Allocated at approval"))
   compose.onNodeWithText("Allocated at approval").assertIsDisplayed()
   tag("payroll-detail").performTouchInput { swipeUp() }; compose.waitForIdle()
   InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot()?.let { b -> File(compose.activity.getExternalFilesDir(null),"qa-historical-allocation.png").outputStream().use { b.compress(Bitmap.CompressFormat.PNG,100,it) }; b.recycle() }
  }
 }
}
