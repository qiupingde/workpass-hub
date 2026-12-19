package com.workpasshub.android

import android.os.Build
import android.view.accessibility.AccessibilityNodeInfo
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.workpasshub.android.data.WorkPassApi
import com.workpasshub.android.ui.WorkPassViewModel
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class LiveLeaveProofStatusQaTest {
 @get:Rule val compose=createAndroidComposeRule<MainActivity>()
 private val qa by lazy { QaUi(compose) }
 private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
 private fun tag(s:String)=compose.onNodeWithTag(s)
 private fun ready() { compose.waitUntil(90_000){!model.state.value.loading&&!model.state.value.busy};assertNull(model.state.value.error) }
 private fun api()=WorkPassApi((compose.activity.application as WorkPassApplication).sessionStore,BuildConfig.DEFAULT_SERVER_URL,true)
 private fun login(number:String) {
  Thread.sleep(11_000)
  if(model.tenantLogin.state.value.selected==null){tag("login-company-search").performTextReplacement("JOURNEY2026");compose.waitUntil(90_000){model.tenantLogin.state.value.searched||model.tenantLogin.state.value.searchFailed};assertFalse(model.tenantLogin.state.value.searchFailed);tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()}
  tag("login-employee-number").performTextReplacement(number);tag("login-password").performTextReplacement(qa.arg("password"));tag("login-password").performImeAction();compose.waitUntil(90_000){!model.state.value.loading&&!model.state.value.busy&&(model.state.value.boot!=null||model.state.value.error!=null)};ready()
 }
 private fun open(scope:String) {
  compose.runOnIdle { model.openLeaves(scope, requestId=qa.arg("requestId")) };ready()
  compose.waitUntil(90_000){model.state.value.leavePage.items.any{it.id==qa.arg("requestId")}}
 }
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
 @Test fun currentReviewerAndEmployeeSeeProofStatusBeforeAndAfterUpload(){
  if(model.tenantLogin.state.value.selected!=null)tag("login-change-company").performScrollTo().performClick()
  login("HR-1001");open("review");val id=qa.arg("requestId")
  compose.onNode(hasScrollToIndexAction()).performScrollToNode(hasTestTag("leave-proof-status-$id"));tag("leave-proof-status-$id").assertTextEquals(qa.text(R.string.leave_proof_missing));qa.screenshot("proof-status-hr-missing")
  qa.logout();login("WK-1001");open("mine")
  compose.onNode(hasScrollToIndexAction()).performScrollToNode(hasTestTag("leave-proof-status-$id"));tag("leave-proof-status-$id").assertTextEquals(qa.text(R.string.leave_proof_missing));qa.screenshot("proof-status-employee-missing")
  tag("leave-evidence-$id").performScrollTo().performClick();val upload=qa.text(R.string.inline_choose_and_upload_evidence_2011f1d0)
  compose.waitUntil(60_000){runCatching{compose.onNodeWithText(upload).assertIsEnabled();true}.getOrDefault(false)}
  compose.onNodeWithText(upload).performScrollTo().performClick();val until=System.currentTimeMillis()+30_000;var picked=false
  while(System.currentTimeMillis()<until&&!picked){picked=pick(qa.arg("proofFilename"));if(!picked)Thread.sleep(300)};assertTrue("Synthetic picker item absent",picked)
  compose.waitUntil(90_000){runCatching{tag("leave-proof-status-$id").assertTextEquals(qa.text(R.string.leave_proof_received));true}.getOrDefault(false)}
  compose.onNode(hasScrollToIndexAction()).performScrollToNode(hasTestTag("leave-proof-status-$id"));qa.screenshot("proof-status-employee-received")
  compose.runOnIdle { model.refresh() };ready();compose.waitUntil(90_000){model.state.value.leavePage.items.any{it.id==id&&it.medicalEvidenceStatus=="received"}}
  compose.onNode(hasScrollToIndexAction()).performScrollToNode(hasTestTag("leave-proof-status-$id"));tag("leave-proof-status-$id").assertTextEquals(qa.text(R.string.leave_proof_received))
  assertTrue(runBlocking { api().leaveAttachments(qa.arg("companyId"),id).any { it.filename==qa.arg("proofFilename") } })
 }
}
