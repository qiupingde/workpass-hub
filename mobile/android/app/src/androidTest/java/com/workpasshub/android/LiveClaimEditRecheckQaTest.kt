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
class LiveClaimEditRecheckQaTest {
 @get:Rule val compose=createAndroidComposeRule<MainActivity>()
 private val qa by lazy { QaUi(compose) };private val model get()=compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] }
 private fun tag(s:String)=compose.onNodeWithTag(s);private fun text(id:Int)=compose.activity.getString(id)
 private fun detail()=runBlocking { WorkPassApi((compose.activity.application as WorkPassApplication).sessionStore,BuildConfig.DEFAULT_SERVER_URL,true).claims(qa.arg("companyId"),"detail",mapOf("id" to qa.arg("claimId"))).jsonObject }
 private fun scroll(id:Int) { tag("claims-screen").performScrollToNode(hasText(text(id))) }
 private fun pickFile(name:String) {
  val automation=InstrumentationRegistry.getInstrumentation().uiAutomation;val deadline=System.currentTimeMillis()+30000;var chosen=false
  while(System.currentTimeMillis()<deadline&&!chosen) {
   val root=automation.rootInActiveWindow;val node=root?.findAccessibilityNodeInfosByText(name)?.firstOrNull { it.text?.toString()?.contains(name,true)==true }
   if(node!=null){val bounds=Rect();node.getBoundsInScreen(bounds);if(!bounds.isEmpty){val now=SystemClock.uptimeMillis();val down=MotionEvent.obtain(now,now,MotionEvent.ACTION_DOWN,bounds.exactCenterX(),bounds.exactCenterY(),0);val up=MotionEvent.obtain(now,now+80,MotionEvent.ACTION_UP,bounds.exactCenterX(),bounds.exactCenterY(),0);down.source=InputDevice.SOURCE_TOUCHSCREEN;up.source=InputDevice.SOURCE_TOUCHSCREEN;automation.injectInputEvent(down,true);automation.injectInputEvent(up,true);down.recycle();up.recycle();Thread.sleep(800);chosen=automation.rootInActiveWindow?.packageName?.toString()==InstrumentationRegistry.getInstrumentation().targetContext.packageName}}
   if(!chosen)Thread.sleep(300)
  }
  if(!chosen){automation.takeScreenshot()?.let{b->java.io.File(compose.activity.getExternalFilesDir(null),"qa-claim-picker-failure.png").outputStream().use{b.compress(android.graphics.Bitmap.CompressFormat.PNG,100,it)};b.recycle()}}
  assertTrue("Synthetic PDF was not selected through Android system picker",chosen)
 }
 @Test fun editedReceiptRequiresFreshDuplicateReviewAfterUpload() {
  compose.waitUntil(90_000){!model.state.value.loading&&!model.state.value.busy}
  if(model.tenantLogin.state.value.selected!=null)tag("login-change-company").performScrollTo().performClick()
  tag("login-company-search").performTextReplacement("JOURNEY2026");compose.waitUntil(90_000){model.tenantLogin.state.value.searched||model.tenantLogin.state.value.searchFailed};assertFalse(model.tenantLogin.state.value.searchFailed)
  tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick();tag("login-employee-number").performTextReplacement(qa.arg("employeeNumber"));tag("login-password").performTextReplacement(qa.arg("password"));tag("login-password").performImeAction()
  compose.waitUntil(90_000){!model.state.value.busy&&!model.state.value.loading&&(model.state.value.boot!=null||model.state.value.error!=null)};assertNull(model.state.value.error)
  val before=detail();assertEquals("draft",before["status"]!!.jsonPrimitive.content);assertTrue(before["draft"]!!.jsonObject["duplicateAcknowledgment"]!!.jsonPrimitive.content.isNotBlank())
  val active=model;compose.runOnIdle{active.navigate(Destination.CLAIMS)}
  compose.waitUntil(90_000){runCatching { tag("claims-screen").performScrollToNode(hasTestTag("claim-open-${qa.arg("claimId")}"));true }.getOrDefault(false)}
  tag("claim-open-${qa.arg("claimId")}").performClick()
  compose.waitUntil(90_000){runCatching { scroll(R.string.claim_edit_0);true }.getOrDefault(false)};compose.onNodeWithText(text(R.string.claim_edit_0)).performClick()
  val amountLabel=compose.activity.getString(R.string.claim_fx_entry_source,"SGD");compose.onNode(hasText(amountLabel) and hasSetTextAction()).performScrollTo().performTextReplacement("12.01")
  val confirmation=text(R.string.claim_edit_6);compose.onNode(isToggleable() and hasAnySibling(hasText(confirmation))).performScrollTo().performClick()
  scroll(R.string.claim_edit_1);compose.onNodeWithText(text(R.string.claim_edit_1)).performClick()
  compose.waitUntil(90_000){runCatching {val d=detail()["draft"]!!.jsonObject;(d["duplicateAcknowledgment"]==null||d["duplicateAcknowledgment"] is JsonNull||d["duplicateAcknowledgment"]!!.jsonPrimitive.content.isEmpty())&&d["receipts"]!!.jsonArray.single().jsonObject["originalCents"]!!.jsonPrimitive.int==1201}.getOrDefault(false)}
  compose.waitUntil(90_000){compose.onAllNodesWithText(text(R.string.claim_duplicate_1)).fetchSemanticsNodes().isNotEmpty()};scroll(R.string.claim_copy_18);compose.onNodeWithText(text(R.string.claim_copy_18)).assertIsNotEnabled()
  scroll(R.string.claim_copy_16);compose.onNodeWithText(text(R.string.claim_copy_16)).performClick();pickFile("qa-recheck-claim.pdf")
  compose.waitUntil(90_000){compose.onAllNodesWithText(text(R.string.claim_copy_46)).fetchSemanticsNodes().isNotEmpty()};scroll(R.string.claim_copy_46);compose.onNodeWithText(text(R.string.claim_copy_46)).performClick()
  compose.waitUntil(90_000){compose.onAllNodesWithText(text(R.string.claim_edit_10)).fetchSemanticsNodes().isNotEmpty()};scroll(R.string.claim_copy_17);compose.onNodeWithText(text(R.string.claim_copy_17)).performClick()
  compose.waitUntil(90_000){runCatching {detail()["draft"]!!.jsonObject["receipts"]!!.jsonArray.single().jsonObject["attachmentIds"]!!.jsonArray.isNotEmpty()}.getOrDefault(false)}
  val ack=detail()["draft"]!!.jsonObject["duplicateAcknowledgment"];assertTrue(ack==null||ack is JsonNull||ack.jsonPrimitive.content.isEmpty())
  scroll(R.string.claim_duplicate_1);compose.onNode(hasText(text(R.string.claim_duplicate_1)) and hasSetTextAction()).performScrollTo().performTextReplacement("Rechecked synthetic receipt after editing")
  scroll(R.string.claim_duplicate_2);compose.onNodeWithText(text(R.string.claim_duplicate_2)).performClick()
  compose.waitUntil(90_000){runCatching {detail()["draft"]!!.jsonObject["duplicateAcknowledgment"]?.jsonPrimitive?.content=="Rechecked synthetic receipt after editing"}.getOrDefault(false)}
  scroll(R.string.claim_copy_18);compose.onNodeWithText(text(R.string.claim_copy_18)).assertIsEnabled().performClick()
  compose.waitUntil(90_000){runCatching {detail()["status"]!!.jsonPrimitive.content=="submitted"}.getOrDefault(false)}
 }
}
