package com.workpasshub.android

import android.os.Build
import android.view.accessibility.AccessibilityNodeInfo
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.workpasshub.android.data.ApiException
import com.workpasshub.android.data.WorkPassApi
import com.workpasshub.android.ui.WorkPassViewModel
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class LiveLeaveProofReminderQaTest {
 @get:Rule val compose=createAndroidComposeRule<MainActivity>()
 private val qa by lazy { QaUi(compose) }
 private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
 private fun tag(s:String)=compose.onNodeWithTag(s)
 private fun ready() { compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy };assertNull(model.state.value.error) }
 private fun api()=WorkPassApi((compose.activity.application as WorkPassApplication).sessionStore,BuildConfig.DEFAULT_SERVER_URL,true)
 private fun login(number:String) {
  tag("login-employee-number").performTextReplacement(number);tag("login-password").performTextReplacement(qa.arg("password"));tag("login-password").performImeAction()
  compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot!=null || model.state.value.error!=null) };ready()
 }
 private fun openInbox() { qa.inbox();ready() }
 private fun pick(text:String):Boolean {
  val root=InstrumentationRegistry.getInstrumentation().uiAutomation.rootInActiveWindow ?: return false
  val query=if(Build.VERSION.SDK_INT<=28)text.take(12) else text
  for(node in root.findAccessibilityNodeInfosByText(query)) {
   if(node.text?.toString()?.contains(query,true)!=true && node.contentDescription?.toString()?.contains(query,true)!=true) continue
   var target:AccessibilityNodeInfo?=node
   while(target!=null) { if(target.isClickable && target.performAction(AccessibilityNodeInfo.ACTION_CLICK)) return true;target=target.parent }
   if(Build.VERSION.SDK_INT<=28) {
    val bounds=android.graphics.Rect();node.getBoundsInScreen(bounds)
    if(!bounds.isEmpty) { val ui=InstrumentationRegistry.getInstrumentation().uiAutomation;val now=android.os.SystemClock.uptimeMillis();val down=android.view.MotionEvent.obtain(now,now,0,bounds.exactCenterX(),bounds.exactCenterY(),0);val up=android.view.MotionEvent.obtain(now,now+80,1,bounds.exactCenterX(),bounds.exactCenterY(),0);down.source=android.view.InputDevice.SOURCE_TOUCHSCREEN;up.source=android.view.InputDevice.SOURCE_TOUCHSCREEN;val sent=ui.injectInputEvent(down,true)&&ui.injectInputEvent(up,true);down.recycle();up.recycle();if(sent){Thread.sleep(800);if(ui.rootInActiveWindow?.packageName!="com.android.documentsui")return true} }
   }
  };return false
 }
 @Test fun employeeSeesAndResolvesPrivateReminder() {
  if(model.tenantLogin.state.value.selected!=null)tag("login-change-company").performScrollTo().performClick()
  tag("login-company-search").performTextReplacement("JOURNEY2026");compose.waitUntil(90_000){model.tenantLogin.state.value.searched||model.tenantLogin.state.value.searchFailed};assertFalse(model.tenantLogin.state.value.searchFailed);tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
  login("WK-2002");openInbox()
  assertFalse(runBlocking { api().inbox(qa.arg("companyId")).items.any { it.sourceType=="leave_evidence" && it.sourceId==qa.arg("requestId") } })
  qa.logout();login("WK-1001");openInbox()
  val reminder=runBlocking { api().inbox(qa.arg("companyId")).items.single { it.sourceType=="leave_evidence" && it.sourceId==qa.arg("requestId") } }
  val foreign=runCatching { runBlocking { api().inbox(qa.arg("secondCompanyId")) } }.exceptionOrNull();assertTrue(foreign is ApiException && foreign.status==403)
  tag("inbox-${reminder.id}").performScrollTo().assertExists()
  compose.onNode(hasText(qa.text(R.string.leave_evidence_reminder)) and hasAnyAncestor(hasTestTag("inbox-${reminder.id}"))).assertExists()
  val due=compose.activity.getString(R.string.leave_evidence_due)+": "+com.workpasshub.android.ui.payroll.PayrollDateDisplay.date("2026-12-09")
  compose.onNode(hasText(due) and hasAnyAncestor(hasTestTag("inbox-${reminder.id}"))).assertExists();qa.screenshot("proof-reminder-inbox")
  compose.onNode(hasText(qa.text(R.string.leave_open)) and hasAnyAncestor(hasTestTag("inbox-${reminder.id}"))).performScrollTo().performClick()
  compose.waitUntil(90_000){model.state.value.leaveRequestId==qa.arg("requestId") && model.state.value.leavePage.items.any { it.id==qa.arg("requestId") }};ready()
  assertEquals("mine",model.state.value.leaveScope);qa.screenshot("proof-reminder-target")
  compose.onNode(hasScrollToIndexAction()).performScrollToNode(hasTestTag("leave-evidence-${qa.arg("requestId")}"));tag("leave-evidence-${qa.arg("requestId")}").performClick()
  val upload=qa.text(R.string.inline_choose_and_upload_evidence_2011f1d0);compose.waitUntil(60_000){runCatching { compose.onNodeWithText(upload).assertIsEnabled();true }.getOrDefault(false)}
  compose.onNodeWithText(upload).performScrollTo().performClick();val until=System.currentTimeMillis()+30_000;var picked=false
  while(System.currentTimeMillis()<until&&!picked){picked=pick(qa.arg("proofFilename"));if(!picked)Thread.sleep(300)};assertTrue("Synthetic document picker item not found",picked)
  compose.waitUntil(90_000){runCatching { runBlocking { api().leaveAttachments(qa.arg("companyId"),qa.arg("requestId")).any { it.filename==qa.arg("proofFilename") } } }.getOrDefault(false)}
  qa.screenshot("proof-reminder-uploaded");qa.nav("home");openInbox()
  assertFalse(runBlocking { api().inbox(qa.arg("companyId")).items.any { it.id==reminder.id } });tag("inbox-${reminder.id}").assertDoesNotExist();qa.screenshot("proof-reminder-cleared")
 }
}
