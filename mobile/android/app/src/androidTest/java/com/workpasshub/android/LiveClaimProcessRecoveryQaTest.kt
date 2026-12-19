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

abstract class RecoveryQaBase {
 @get:Rule val compose=createAndroidComposeRule<MainActivity>()
 private val qa by lazy { QaUi(compose) };protected fun arg(name:String)=qa.arg(name);protected val model get()=compose.runOnIdle{ViewModelProvider(compose.activity)[WorkPassViewModel::class.java]}
 protected fun tag(s:String)=compose.onNodeWithTag(s);protected fun text(id:Int)=compose.activity.getString(id)
 protected fun api()=WorkPassApi((compose.activity.application as WorkPassApplication).sessionStore,BuildConfig.DEFAULT_SERVER_URL,true)
 protected fun detail()=runBlocking{api().claims(arg("companyId"),"detail",mapOf("id" to arg("claimId"))).jsonObject}
 protected fun recover()=runBlocking{api().unlinkedClaimUploads(arg("companyId"),arg("claimId"))}
 protected fun scroll(id:Int){tag("claims-screen").performScrollToNode(hasText(text(id)))}
 protected fun openClaim(){val active=model;compose.runOnIdle{active.navigate(Destination.CLAIMS)};compose.waitUntil(90_000){runCatching{tag("claims-screen").performScrollToNode(hasTestTag("claim-open-${arg("claimId")}"));true}.getOrDefault(false)};tag("claim-open-${arg("claimId")}").performClick();compose.waitUntil(90_000){runCatching{scroll(R.string.claim_copy_16);true}.getOrDefault(false)}}
 protected fun restored(){compose.waitUntil(90_000){!model.state.value.loading&&!model.state.value.busy&&(model.state.value.boot!=null||model.state.value.error!=null)};assertNull(model.state.value.error);assertNotNull(model.state.value.boot)}
 protected fun pick(name:String){val a=InstrumentationRegistry.getInstrumentation().uiAutomation;val deadline=System.currentTimeMillis()+30000;var chosen=false;while(System.currentTimeMillis()<deadline&&!chosen){val needle=name.take(12);val node=a.rootInActiveWindow?.findAccessibilityNodeInfosByText(needle)?.firstOrNull{it.text?.toString()?.contains(needle,true)==true};if(node!=null){val r=Rect();node.getBoundsInScreen(r);if(!r.isEmpty){val n=SystemClock.uptimeMillis();val down=MotionEvent.obtain(n,n,MotionEvent.ACTION_DOWN,r.exactCenterX(),r.exactCenterY(),0);val up=MotionEvent.obtain(n,n+80,MotionEvent.ACTION_UP,r.exactCenterX(),r.exactCenterY(),0);down.source=InputDevice.SOURCE_TOUCHSCREEN;up.source=InputDevice.SOURCE_TOUCHSCREEN;a.injectInputEvent(down,true);a.injectInputEvent(up,true);down.recycle();up.recycle();Thread.sleep(800);chosen=a.rootInActiveWindow?.packageName?.toString()==InstrumentationRegistry.getInstrumentation().targetContext.packageName}};if(!chosen)Thread.sleep(300)};assertTrue("Synthetic file not selected",chosen)}
}

@RunWith(AndroidJUnit4::class)
class ClaimProcessRecoveryUploadQaTest:RecoveryQaBase(){
 @Test fun uploadCommittedButResponseLost(){
  compose.waitUntil(90_000){!model.state.value.loading&&!model.state.value.busy};if(model.tenantLogin.state.value.selected!=null)tag("login-change-company").performScrollTo().performClick()
  tag("login-company-search").performTextReplacement("JOURNEY2026");compose.waitUntil(90_000){model.tenantLogin.state.value.searched||model.tenantLogin.state.value.searchFailed};assertFalse(model.tenantLogin.state.value.searchFailed)
  tag("login-company-${arg("companyId")}").performScrollTo().performClick();tag("login-employee-number").performTextReplacement(arg("employeeNumber"));tag("login-password").performTextReplacement(arg("password"));tag("login-password").performImeAction();restored();openClaim()
  scroll(R.string.claim_copy_16);compose.onNodeWithText(text(R.string.claim_copy_16)).assertIsEnabled().performClick();pick("qa-recovery.pdf")
  compose.waitUntil(90_000){compose.onAllNodesWithText(text(R.string.claim_copy_28)).fetchSemanticsNodes().isNotEmpty()};assertEquals(1,recover().size)
 }
}
@RunWith(AndroidJUnit4::class)
class ClaimProcessRecoveryAddQaTest:RecoveryQaBase(){
 @Test fun restartFindsUnlinkedUploadAndAddsIt(){
  restored();openClaim();val pending=recover();assertEquals(1,pending.size);val token=pending.single()["uploadToken"]!!.jsonPrimitive.content
  compose.waitUntil(90_000){runCatching{tag("claims-screen").performScrollToNode(hasTestTag("claim-recover-$token"));true}.getOrDefault(false)};tag("claim-recover-$token").performClick()
  scroll(R.string.claim_copy_46);compose.onNodeWithText(text(R.string.claim_copy_46)).performClick()
  compose.waitUntil(90_000){runCatching{detail()["attachments"]!!.jsonArray.any{it.jsonObject["state"]!!.jsonPrimitive.content=="active"}}.getOrDefault(false)}
  assertTrue(recover().isEmpty());assertTrue(detail()["draft"]!!.jsonObject["receipts"]!!.jsonArray.single().jsonObject["attachmentIds"]!!.jsonArray.isEmpty())
 }
}
@RunWith(AndroidJUnit4::class)
class ClaimProcessRecoveryLinkQaTest:RecoveryQaBase(){
 @Test fun secondRestartCanLinkPreviouslyAddedFile(){
  restored();openClaim();assertTrue(recover().isEmpty());compose.waitUntil(90_000){runCatching{scroll(R.string.claim_copy_32);true}.getOrDefault(false)}
  compose.onNodeWithText(text(R.string.claim_copy_32)).performClick();scroll(R.string.claim_copy_17);compose.onNodeWithText(text(R.string.claim_copy_17)).performClick()
  compose.waitUntil(90_000){runCatching{detail()["draft"]!!.jsonObject["receipts"]!!.jsonArray.single().jsonObject["attachmentIds"]!!.jsonArray.size==1}.getOrDefault(false)}
  assertTrue(recover().isEmpty());assertEquals("draft",detail()["status"]!!.jsonPrimitive.content)
 }
}
