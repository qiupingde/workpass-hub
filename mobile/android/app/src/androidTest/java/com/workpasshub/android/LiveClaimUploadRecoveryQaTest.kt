package com.workpasshub.android

import android.graphics.Rect
import android.view.MotionEvent
import android.view.InputDevice
import android.os.SystemClock
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.workpasshub.android.data.WorkPassApi
import com.workpasshub.android.ui.Destination
import com.workpasshub.android.ui.WorkPassViewModel
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class LiveClaimUploadRecoveryQaTest {
 @get:Rule val compose=createAndroidComposeRule<MainActivity>()
 private val qa by lazy { QaUi(compose) };private val model get()=compose.runOnIdle{ViewModelProvider(compose.activity)[WorkPassViewModel::class.java]}
 private fun tag(s:String)=compose.onNodeWithTag(s);private fun text(id:Int)=compose.activity.getString(id)
 private fun detail()=runBlocking { WorkPassApi((compose.activity.application as WorkPassApplication).sessionStore,BuildConfig.DEFAULT_SERVER_URL,true).claims(qa.arg("companyId"),"detail",mapOf("id" to qa.arg("claimId"))).jsonObject }
 private fun scroll(id:Int){tag("claims-screen").performScrollToNode(hasText(text(id)))}
 private fun pick(name:String){
  val a=InstrumentationRegistry.getInstrumentation().uiAutomation;val deadline=System.currentTimeMillis()+30000;var chosen=false
  while(System.currentTimeMillis()<deadline&&!chosen){val needle=name.take(12);val node=a.rootInActiveWindow?.findAccessibilityNodeInfosByText(needle)?.firstOrNull{it.text?.toString()?.contains(needle,true)==true};if(node!=null){val r=Rect();node.getBoundsInScreen(r);if(!r.isEmpty){val n=SystemClock.uptimeMillis();val down=MotionEvent.obtain(n,n,MotionEvent.ACTION_DOWN,r.exactCenterX(),r.exactCenterY(),0);val up=MotionEvent.obtain(n,n+80,MotionEvent.ACTION_UP,r.exactCenterX(),r.exactCenterY(),0);down.source=InputDevice.SOURCE_TOUCHSCREEN;up.source=InputDevice.SOURCE_TOUCHSCREEN;a.injectInputEvent(down,true);a.injectInputEvent(up,true);down.recycle();up.recycle();Thread.sleep(800);chosen=a.rootInActiveWindow?.packageName?.toString()==InstrumentationRegistry.getInstrumentation().targetContext.packageName}};if(!chosen)Thread.sleep(300)}
  assertTrue("Synthetic file not selected in system picker: $name",chosen)
 }
 private fun attach(expected:Int){
  compose.waitUntil(90_000){compose.onAllNodesWithText(text(R.string.claim_copy_46)).fetchSemanticsNodes().isNotEmpty()}
  scroll(R.string.claim_copy_16);compose.onNodeWithText(text(R.string.claim_copy_16)).assertIsNotEnabled()
  assertTrue("Navigation must stay locked while an upload awaits association",model.state.value.claimLocked)
  scroll(R.string.claim_copy_46);compose.onNodeWithText(text(R.string.claim_copy_46)).performClick()
  compose.waitUntil(90_000){compose.onAllNodesWithText(text(R.string.claim_edit_10)).fetchSemanticsNodes().isNotEmpty()}
  scroll(R.string.claim_copy_16);compose.onNodeWithText(text(R.string.claim_copy_16)).assertIsNotEnabled()
  scroll(R.string.claim_copy_17);compose.onNodeWithText(text(R.string.claim_copy_17)).performClick()
  compose.waitUntil(90_000){runCatching{detail()["draft"]!!.jsonObject["receipts"]!!.jsonArray.single().jsonObject["attachmentIds"]!!.jsonArray.size==expected}.getOrDefault(false)}
  compose.waitUntil(90_000){!model.state.value.claimLocked}
 }
 @Test fun cancelledSelectionAndLostResponseAreRecoverableAndTwoFilesPersist() {
  compose.waitUntil(90_000){!model.state.value.loading&&!model.state.value.busy};if(model.tenantLogin.state.value.selected!=null)tag("login-change-company").performScrollTo().performClick()
  tag("login-company-search").performTextReplacement("JOURNEY2026");compose.waitUntil(90_000){model.tenantLogin.state.value.searched||model.tenantLogin.state.value.searchFailed};assertFalse(model.tenantLogin.state.value.searchFailed)
  tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick();tag("login-employee-number").performTextReplacement(qa.arg("employeeNumber"));tag("login-password").performTextReplacement(qa.arg("password"));tag("login-password").performImeAction()
  compose.waitUntil(90_000){!model.state.value.busy&&!model.state.value.loading&&(model.state.value.boot!=null||model.state.value.error!=null)};assertNull(model.state.value.error)
  val active=model;compose.runOnIdle{active.navigate(Destination.CLAIMS)};compose.waitUntil(90_000){runCatching{tag("claims-screen").performScrollToNode(hasTestTag("claim-open-${qa.arg("claimId")}"));true}.getOrDefault(false)};tag("claim-open-${qa.arg("claimId")}").performClick()
  compose.waitUntil(90_000){runCatching{scroll(R.string.claim_copy_16);true}.getOrDefault(false)}
  compose.onNodeWithText(text(R.string.claim_copy_16)).performClick();val automation=InstrumentationRegistry.getInstrumentation().uiAutomation
  compose.waitUntil(30_000){automation.rootInActiveWindow?.packageName?.toString()!=InstrumentationRegistry.getInstrumentation().targetContext.packageName}
  repeat(5){ if(automation.rootInActiveWindow?.packageName?.toString()!=InstrumentationRegistry.getInstrumentation().targetContext.packageName){automation.performGlobalAction(android.accessibilityservice.AccessibilityService.GLOBAL_ACTION_BACK);Thread.sleep(500)} }
  compose.waitUntil(30_000){automation.rootInActiveWindow?.packageName?.toString()==InstrumentationRegistry.getInstrumentation().targetContext.packageName};compose.waitForIdle()
  assertEquals(0,detail()["draft"]!!.jsonObject["receipts"]!!.jsonArray.single().jsonObject["attachmentIds"]!!.jsonArray.size)
  scroll(R.string.claim_copy_16);compose.onNodeWithText(text(R.string.claim_copy_16)).assertIsEnabled().performClick();pick("qa-upload-one.pdf")
  compose.waitUntil(90_000){compose.onAllNodesWithText(text(R.string.claim_copy_28)).fetchSemanticsNodes().isNotEmpty()}
  scroll(R.string.claim_copy_28);compose.onNodeWithText(text(R.string.claim_copy_28)).performClick();attach(1)
  scroll(R.string.claim_copy_16);compose.onNodeWithText(text(R.string.claim_copy_16)).assertIsEnabled().performClick();pick("qa-upload-two.pdf");attach(2)
  val ids=detail()["draft"]!!.jsonObject["receipts"]!!.jsonArray.single().jsonObject["attachmentIds"]!!.jsonArray;assertEquals(2,ids.distinct().size)
  scroll(R.string.claim_copy_16);compose.onNodeWithText(text(R.string.claim_copy_16)).assertIsEnabled().performClick();pick("qa-upload-three.pdf")
  compose.waitUntil(90_000){compose.onAllNodesWithText(text(R.string.claim_copy_46)).fetchSemanticsNodes().isNotEmpty()};scroll(R.string.claim_copy_46);compose.onNodeWithText(text(R.string.claim_copy_46)).performClick()
  compose.waitUntil(90_000){compose.onAllNodesWithTag("claim-discard-unlinked").fetchSemanticsNodes().isNotEmpty()}
  tag("claims-screen").performScrollToNode(hasTestTag("claim-discard-unlinked"));tag("claim-discard-unlinked").performClick()
  compose.onNodeWithText(text(R.string.claim_discard_retention)).assertIsDisplayed();tag("claim-confirm-discard").performClick()
  compose.waitUntil(90_000){!model.state.value.claimLocked};assertEquals(2,detail()["draft"]!!.jsonObject["receipts"]!!.jsonArray.single().jsonObject["attachmentIds"]!!.jsonArray.size)
  scroll(R.string.claim_duplicate_1);compose.onNode(hasText(text(R.string.claim_duplicate_1)) and hasSetTextAction()).performScrollTo().performTextReplacement("Reviewed after both synthetic uploads")
  scroll(R.string.claim_duplicate_2);compose.onNodeWithText(text(R.string.claim_duplicate_2)).performClick();compose.waitUntil(90_000){runCatching{detail()["draft"]!!.jsonObject["duplicateAcknowledgment"]?.jsonPrimitive?.content=="Reviewed after both synthetic uploads"}.getOrDefault(false)}
  scroll(R.string.claim_copy_18);compose.onNodeWithText(text(R.string.claim_copy_18)).assertIsEnabled().performClick();compose.waitUntil(90_000){runCatching{detail()["status"]!!.jsonPrimitive.content=="submitted"}.getOrDefault(false)}
 }
}
