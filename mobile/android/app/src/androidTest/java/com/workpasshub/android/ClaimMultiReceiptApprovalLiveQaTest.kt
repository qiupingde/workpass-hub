package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.workpasshub.android.ui.WorkPassViewModel
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class ClaimMultiReceiptApprovalLiveQaTest {
 @get:Rule val compose = createAndroidComposeRule<MainActivity>()
 private val qa by lazy { QaUi(compose) }
 private val args by lazy { InstrumentationRegistry.getArguments() }
 private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
 private fun arg(name: String) = requireNotNull(args.getString(name))
 private fun tag(name: String) = compose.onNodeWithTag(name)
 private fun text(id: Int) = qa.text(id)
 private fun scrollText(s: String) { compose.onNode(hasScrollToIndexAction()).performScrollToNode(hasText(s, substring = true)) }
 private fun ready(s: String) { compose.waitUntil(90_000) { compose.onAllNodesWithText(s).fetchSemanticsNodes().isNotEmpty() } }
 private fun field(id: Int, value: String, last: Boolean = false) { val nodes=compose.onAllNodes(hasText(text(id)) and hasSetTextAction()); (if(last) nodes.onLast() else nodes.onFirst()).performScrollTo().performTextReplacement(value) }
 private fun login(number: String) {
  compose.waitUntil(90000) { !model.state.value.loading && !model.state.value.busy }
  if (model.state.value.boot != null) qa.logout()
  try { runBlocking { qa.api().searchLoginCompanies(arg("companyCode")) } } catch (e: Exception) { throw AssertionError("Synthetic company discovery failed: ${e.javaClass.simpleName}: ${e.message}") }
  if (model.tenantLogin.state.value.selected != null) tag("login-change-company").performScrollTo().performClick()
  tag("login-company-search").performTextReplacement(arg("companyCode"))
  compose.waitUntil(90000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
  assertFalse(model.tenantLogin.state.value.searchFailed)
  tag("login-company-${arg("companyId")}").performScrollTo().performClick()
  tag("login-employee-number").performTextReplacement(number); tag("login-password").performTextReplacement(arg("password")); tag("login-password").performImeAction()
  compose.waitUntil(90000) { !model.state.value.loading && !model.state.value.busy && model.state.value.boot != null }
 }
 private fun pickFile(filename: String) {
  scrollText(text(R.string.claim_copy_16)); compose.onNodeWithText(text(R.string.claim_copy_16)).performClick()
  val automation = InstrumentationRegistry.getInstrumentation().uiAutomation
  val deadline=System.currentTimeMillis()+30000
  var chosen=false
  while (System.currentTimeMillis()<deadline && !chosen) {
   val root=automation.rootInActiveWindow
   val node=root?.findAccessibilityNodeInfosByText(filename.take(12))?.firstOrNull { it.text?.toString()?.contains(filename.take(12),true)==true }
   if(node!=null) {
    var sent=false
    if (android.os.Build.VERSION.SDK_INT >= 29) {
     var target: android.view.accessibility.AccessibilityNodeInfo?=node
     while(target!=null) { if(target.isClickable && target.performAction(android.view.accessibility.AccessibilityNodeInfo.ACTION_CLICK)) { sent=true; break }; target=target.parent }
    } else {
     val bounds=android.graphics.Rect(); node.getBoundsInScreen(bounds)
     if(!bounds.isEmpty) { val now=android.os.SystemClock.uptimeMillis(); val down=android.view.MotionEvent.obtain(now,now,android.view.MotionEvent.ACTION_DOWN,bounds.exactCenterX(),bounds.exactCenterY(),0); val up=android.view.MotionEvent.obtain(now,now+80,android.view.MotionEvent.ACTION_UP,bounds.exactCenterX(),bounds.exactCenterY(),0); down.source=android.view.InputDevice.SOURCE_TOUCHSCREEN; up.source=android.view.InputDevice.SOURCE_TOUCHSCREEN; sent=automation.injectInputEvent(down,true) && automation.injectInputEvent(up,true); down.recycle(); up.recycle() }
    }
    if(sent) { Thread.sleep(800); val foreground=automation.rootInActiveWindow?.packageName?.toString(); System.err.println("Picker touch returned; inTargetApp=${foreground == InstrumentationRegistry.getInstrumentation().targetContext.packageName}"); chosen=foreground == InstrumentationRegistry.getInstrumentation().targetContext.packageName }

   }
   if(!chosen) Thread.sleep(300)
  }
  if (!chosen) {
   val root=automation.rootInActiveWindow
   fun dump(n: android.view.accessibility.AccessibilityNodeInfo?, depth: Int = 0) { if(n==null || depth>8)return; if(!n.text.isNullOrBlank() || !n.contentDescription.isNullOrBlank()) System.err.println("Picker node text=${n.text} desc=${n.contentDescription} clickable=${n.isClickable}"); for(i in 0 until n.childCount) dump(n.getChild(i),depth+1) }
   dump(root)
   automation.takeScreenshot()?.let { bitmap -> java.io.File(InstrumentationRegistry.getInstrumentation().targetContext.getExternalFilesDir(null),"qa-claim-picker-failure.png").outputStream().use { bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG,100,it) }; bitmap.recycle() }
  }
  assertTrue("Synthetic file not selected in Android system picker: $filename",chosen)
 }
 @Test fun multiReceiptSubmissionAndIndependentReview() {
  login(arg("employeeNumber")); scrollText(text(R.string.claim_copy_0)); compose.onNodeWithText(text(R.string.claim_copy_0)).performClick()
  ready(text(R.string.claim_copy_7)); field(R.string.claim_copy_9,"2026-10-29"); field(R.string.claim_copy_10,"SynthTaxiMobile"); field(R.string.claim_copy_11,"SYN-M-001"); tag("claim-new-amount").performScrollTo().performTextReplacement("13.58"); field(R.string.claim_copy_13,"Synthetic multi receipt mobile")
  scrollText(text(R.string.claim_copy_44)); compose.onNode(isToggleable() and hasAnySibling(hasText(text(R.string.claim_copy_44)))).performClick()
  scrollText(text(R.string.claim_copy_14)); compose.onNodeWithText(text(R.string.claim_copy_14)).performClick()
  val company=arg("companyId")
  compose.waitUntil(90000) { runCatching { runBlocking { qa.api().claims(company,"own").jsonArray.any { it.jsonObject["amountCents"]?.jsonPrimitive?.intOrNull == 1358 } } }.getOrDefault(false) }
  scrollText(text(R.string.claim_edit_0)); compose.onNodeWithText(text(R.string.claim_edit_0)).performClick()
  scrollText(text(R.string.claim_edit_2)); compose.onNodeWithText(text(R.string.claim_edit_2)).performClick()
  field(R.string.claim_copy_9,"2026-10-30",true); field(R.string.claim_copy_10,"SynthBusMobile",true); field(R.string.claim_copy_11,"SYN-M-002",true)
  val amountLabel=compose.activity.getString(R.string.claim_fx_entry_source, "SGD"); compose.onAllNodes(hasText(amountLabel) and hasSetTextAction()).onLast().performScrollTo().performTextReplacement("2.30")
  val confirm=text(R.string.claim_edit_6); compose.onAllNodes(isToggleable() and hasAnySibling(hasText(confirm))).onLast().performScrollTo().performClick()
  scrollText(text(R.string.claim_edit_1)); compose.onNodeWithText(text(R.string.claim_edit_1)).performClick()
  compose.waitUntil(90000) { runCatching { runBlocking { qa.api().claims(company,"own").jsonArray.any { it.jsonObject["amountCents"]?.jsonPrimitive?.intOrNull == 1588 } } }.getOrDefault(false) }
  scrollText("SynthBusMobile"); qa.screenshot("claim-multi-saved")
  scrollText(text(R.string.claim_copy_22)); compose.onNodeWithText(text(R.string.claim_copy_22)).performClick()
  scrollText("SynthBusMobile"); qa.screenshot("claim-multi-refreshed")
  val claimId=runBlocking { qa.api().claims(company,"own").jsonArray.first { it.jsonObject["amountCents"]?.jsonPrimitive?.intOrNull == 1588 }.jsonObject["id"]!!.jsonPrimitive.content }
  for ((index, filename) in listOf("qa-receiptB-test.png", "qa-claim26.png").withIndex()) {
   pickFile(filename)
   try { compose.waitUntil(30000) { compose.onAllNodesWithText(text(R.string.claim_copy_46)).fetchSemanticsNodes().isNotEmpty() } } catch (e: Throwable) { qa.screenshot("claim-after-picker-timeout"); runCatching { compose.onRoot().printToLog("ClaimPickerAfter") }; throw e }
   scrollText(text(R.string.claim_copy_46)); compose.onNodeWithText(text(R.string.claim_copy_46)).performClick()
   compose.waitUntil(90000) { compose.onAllNodesWithText(text(R.string.claim_edit_10)).fetchSemanticsNodes().isNotEmpty() }
   val label=compose.activity.getString(R.string.claim_edit_4,index+1)
   scrollText(label); compose.onNodeWithText(label,substring=true).performClick()
   scrollText(text(R.string.claim_copy_17)); compose.onNodeWithText(text(R.string.claim_copy_17)).performClick()
   compose.waitUntil(90000) { runCatching { runBlocking { qa.api().claims(company,"detail",mapOf("id" to claimId)).jsonObject["draft"]!!.jsonObject["receipts"]!!.jsonArray[index].jsonObject["attachmentIds"]!!.jsonArray.isNotEmpty() } }.getOrDefault(false) }
  }
  val receipts=runBlocking { qa.api().claims(company,"detail",mapOf("id" to claimId)).jsonObject["draft"]!!.jsonObject["receipts"]!!.jsonArray }
  assertNotEquals(receipts[0].jsonObject["attachmentIds"]!!.jsonArray[0],receipts[1].jsonObject["attachmentIds"]!!.jsonArray[0]); qa.screenshot("claim-multi-attachments")
  val workerReview = runCatching { runBlocking { qa.api().claims(company,"review") } }.exceptionOrNull()
  assertTrue("Employee must not review claims",workerReview is com.workpasshub.android.data.ApiException && workerReview.status == 403)
  val foreign = runCatching { runBlocking { qa.api().claims(arg("foreignCompanyId"),"detail",mapOf("id" to claimId)) } }.exceptionOrNull()
  assertTrue("Foreign tenant detail must be denied",foreign is com.workpasshub.android.data.ApiException && foreign.status in listOf(403,404))
  if (compose.onAllNodesWithText(text(R.string.claim_duplicate_1)).fetchSemanticsNodes().isNotEmpty()) {
   field(R.string.claim_duplicate_1,"Reviewed synthetic test expense"); scrollText(text(R.string.claim_duplicate_2)); compose.onNodeWithText(text(R.string.claim_duplicate_2)).performClick()
   compose.waitUntil(90000) { runCatching { runBlocking { qa.api().claims(company,"detail",mapOf("id" to claimId)).jsonObject["draft"]!!.jsonObject["duplicateAcknowledgment"]?.jsonPrimitive?.content == "Reviewed synthetic test expense" } }.getOrDefault(false) }
  }
  scrollText(text(R.string.claim_copy_18)); compose.onNodeWithText(text(R.string.claim_copy_18)).performClick()
  compose.waitUntil(90000) { runCatching { runBlocking { qa.api().claims(company,"detail",mapOf("id" to claimId)).jsonObject["status"]!!.jsonPrimitive.content == "submitted" } }.getOrDefault(false) }
  qa.screenshot("claim-multi-submitted")
  qa.logout(); login(arg("supervisorNumber")); scrollText(text(R.string.claim_copy_0)); compose.onNodeWithText(text(R.string.claim_copy_0)).performClick()
  ready(text(R.string.claim_copy_6)); scrollText(text(R.string.claim_copy_6)); compose.onNodeWithText(text(R.string.claim_copy_6)).performClick()
  compose.waitUntil(90000) { runCatching { runBlocking { qa.api().claims(company,"review").jsonArray.any { it.jsonObject["id"]?.jsonPrimitive?.content == claimId } } }.getOrDefault(false) }
  compose.waitUntil(90000) { compose.onAllNodesWithText("15.88", substring = true).fetchSemanticsNodes().isNotEmpty() }
  scrollText("15.88"); compose.onAllNodesWithText(text(R.string.claim_copy_24)).onFirst().performScrollTo().performClick()
  compose.waitUntil(90000) { compose.onAllNodesWithText("SynthBusMobile", substring = true).fetchSemanticsNodes().isNotEmpty() }
  scrollText("SynthBusMobile"); field(R.string.claim_copy_21,"Synthetic review approved",true)
  scrollText(text(R.string.claim_copy_19)); compose.onNodeWithText(text(R.string.claim_copy_19)).performClick()
  compose.waitUntil(90000) { runCatching { runBlocking { qa.api().claims(company,"detail",mapOf("id" to claimId)).jsonObject["status"]!!.jsonPrimitive.content == "approved" } }.getOrDefault(false) }; qa.screenshot("claim-multi-approved")
 }

}
