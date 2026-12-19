package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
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
class LiveClaimDuplicateAttachmentQaTest {
 @get:Rule val compose=createAndroidComposeRule<MainActivity>()
 private val qa by lazy { QaUi(compose) }
 private val model get()=compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] }
 private fun tag(value:String)=compose.onNodeWithTag(value)
 private fun text(id:Int)=compose.activity.getString(id)
 private fun api()=WorkPassApi((compose.activity.application as WorkPassApplication).sessionStore,BuildConfig.DEFAULT_SERVER_URL,true)
 private fun detail(id:String)=runBlocking { api().claims(qa.arg("companyId"),"detail",mapOf("id" to id)).jsonObject }
 private fun signal(id:String)=runBlocking { api().claims(qa.arg("companyId"),"duplicates",mapOf("id" to id)).jsonObject["hasPossibleDuplicate"]!!.jsonPrimitive.boolean }
 private fun scroll(id:Int){tag("claims-screen").performScrollToNode(hasText(text(id)))}
 private fun open(id:String,purpose:String){
  compose.waitUntil(90_000){runCatching {tag("claims-screen").performScrollToNode(hasTestTag("claim-open-$id"));true}.getOrDefault(false)}
  tag("claim-open-$id").performClick()
  compose.waitUntil(90_000){runCatching {tag("claims-screen").performScrollToNode(hasText(purpose));true}.getOrDefault(false)}
  compose.waitUntil(90_000){runCatching {scroll(R.string.claim_copy_18);true}.getOrDefault(false)}
 }
 private fun submitClean(id:String,purpose:String){
  open(id,purpose); assertFalse("Unexpected server duplicate for $purpose",signal(id))
  compose.onAllNodesWithText(text(R.string.claim_duplicate_0)).assertCountEquals(0)
  compose.onNodeWithText(text(R.string.claim_copy_18)).assertIsEnabled().performClick()
  compose.waitUntil(90_000){runCatching {detail(id)["status"]!!.jsonPrimitive.content=="submitted"}.getOrDefault(false)}
 }
 @Test fun removedAndUnlinkedAreNotDuplicatesButLinkedFileIs() {
  compose.waitUntil(90_000){!model.state.value.loading&&!model.state.value.busy}
  if(model.tenantLogin.state.value.selected!=null)tag("login-change-company").performScrollTo().performClick()
  tag("login-company-search").performTextReplacement("JOURNEY2026")
  compose.waitUntil(90_000){model.tenantLogin.state.value.searched||model.tenantLogin.state.value.searchFailed};assertFalse(model.tenantLogin.state.value.searchFailed)
  tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
  tag("login-employee-number").performTextReplacement(qa.arg("employeeNumber"));tag("login-password").performTextReplacement(qa.arg("initialPassword"));tag("login-password").performImeAction()
  compose.waitUntil(90_000){!model.state.value.busy&&!model.state.value.loading&&(model.state.value.boot!=null||model.tenantLogin.state.value.passwordChangeRequired||model.state.value.error!=null)}
  if(model.tenantLogin.state.value.passwordChangeRequired){
   tag("login-current-password").performScrollTo().performTextReplacement(qa.arg("initialPassword"));tag("login-new-password").performScrollTo().performTextReplacement(qa.arg("newPassword"));tag("login-confirm-password").performScrollTo().performTextReplacement(qa.arg("newPassword"));tag("login-change-password").performScrollTo().performClick()
  }
  compose.waitUntil(90_000){!model.state.value.busy&&!model.state.value.loading&&(model.state.value.boot!=null||model.state.value.error!=null)}
  assertNull(model.state.value.error);assertNotNull(model.state.value.boot)
  val active=model;compose.runOnIdle {active.navigate(Destination.CLAIMS)}
  submitClean(qa.arg("removed"),"Synthetic candidate-removed")
  submitClean(qa.arg("unlinked"),"Synthetic candidate-unlinked")
  val linked=qa.arg("linked");open(linked,"Synthetic candidate-linked");assertTrue(signal(linked))
  scroll(R.string.claim_duplicate_0);compose.onNodeWithText(text(R.string.claim_duplicate_0)).assertIsDisplayed()
  scroll(R.string.claim_copy_18);compose.onNodeWithText(text(R.string.claim_copy_18)).assertIsNotEnabled()
  scroll(R.string.claim_duplicate_1);compose.onNode(hasText(text(R.string.claim_duplicate_1)) and hasSetTextAction()).performScrollTo().performTextReplacement("Checked real synthetic duplicate")
  scroll(R.string.claim_duplicate_2);compose.onNodeWithText(text(R.string.claim_duplicate_2)).performClick()
  compose.waitUntil(90_000){runCatching {detail(linked)["draft"]!!.jsonObject["duplicateAcknowledgment"]?.jsonPrimitive?.content=="Checked real synthetic duplicate"}.getOrDefault(false)}
  scroll(R.string.claim_copy_18);compose.onNodeWithText(text(R.string.claim_copy_18)).assertIsEnabled().performClick()
  compose.waitUntil(90_000){runCatching {detail(linked)["status"]!!.jsonPrimitive.content=="submitted"}.getOrDefault(false)}
 }
}
