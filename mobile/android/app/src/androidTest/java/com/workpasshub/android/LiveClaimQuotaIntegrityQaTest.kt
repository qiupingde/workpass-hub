package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.data.ApiException
import com.workpasshub.android.data.WorkPassApi
import com.workpasshub.android.ui.Destination
import com.workpasshub.android.ui.WorkPassViewModel
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.util.UUID

abstract class QuotaIntegrityQaBase {
 @get:Rule val compose=createAndroidComposeRule<MainActivity>()
 private val qa by lazy {QaUi(compose)}
 protected fun arg(name:String)=qa.arg(name)
 protected fun capture()=qa.screenshot("claim-quota-error")
 protected val model get()=compose.runOnIdle{ViewModelProvider(compose.activity)[WorkPassViewModel::class.java]}
 protected fun tag(s:String)=compose.onNodeWithTag(s)
 protected fun text(id:Int)=compose.activity.getString(id)
 protected fun api()=WorkPassApi((compose.activity.application as WorkPassApplication).sessionStore,BuildConfig.DEFAULT_SERVER_URL,true)
 protected fun detail()=runBlocking {api().claims(arg("companyId"),"detail",mapOf("id" to arg("claimId"))).jsonObject}
 protected fun login(number:String) {
  compose.waitUntil(90_000){!model.state.value.loading&&!model.state.value.busy}
  if(model.tenantLogin.state.value.selected!=null)tag("login-change-company").performScrollTo().performClick()
  tag("login-company-search").performTextReplacement("JOURNEY2026");compose.waitUntil(90_000){model.tenantLogin.state.value.searched||model.tenantLogin.state.value.searchFailed};assertFalse(model.tenantLogin.state.value.searchFailed)
  tag("login-company-${arg("companyId")}").performScrollTo().performClick();tag("login-employee-number").performTextReplacement(number);tag("login-password").performTextReplacement(arg("password"));tag("login-password").performImeAction()
  compose.waitUntil(90_000){!model.state.value.loading&&!model.state.value.busy&&(model.state.value.boot!=null||model.state.value.error!=null)};assertNull(model.state.value.error);assertNotNull(model.state.value.boot)
 }
 protected fun openReview() {
  val active=model;compose.runOnIdle{active.navigate(Destination.CLAIMS)}
  compose.waitUntil(90_000){compose.onAllNodesWithText(text(R.string.claim_copy_6)).fetchSemanticsNodes().isNotEmpty()};compose.onNodeWithText(text(R.string.claim_copy_6)).performClick()
  compose.waitUntil(90_000){runCatching{tag("claims-screen").performScrollToNode(hasTestTag("claim-open-${arg("claimId")}"));true}.getOrDefault(false)}
  tag("claim-open-${arg("claimId")}").performClick()
  compose.waitUntil(90_000){runCatching{tag("claims-screen").performScrollToNode(hasText("Synthetic quota error"));true}.getOrDefault(false)}
  compose.waitUntil(90_000){compose.onAllNodes(hasText(text(R.string.claim_copy_21)) and hasSetTextAction()).fetchSemanticsNodes().isNotEmpty()}
 }
 protected fun approve() {
  compose.onNode(hasText(text(R.string.claim_copy_21)) and hasSetTextAction()).performScrollTo().performTextReplacement("Synthetic independent review")
  tag("claims-screen").performScrollToNode(hasText(text(R.string.claim_copy_19)));compose.onNodeWithText(text(R.string.claim_copy_19)).assertIsEnabled().performClick()
 }
}
@RunWith(AndroidJUnit4::class)
class ClaimQuotaWorkerPermissionQaTest:QuotaIntegrityQaBase(){
 @Test fun employeeCannotApproveOwnSubmittedClaim(){
  login(arg("workerNumber"));val initial=detail();assertEquals("submitted",initial["status"]!!.jsonPrimitive.content)
  val payload=buildJsonObject{put("id",arg("claimId"));put("version",initial["version"]!!.jsonPrimitive.int);put("decision","approve");put("reason","Synthetic unauthorized review");put("operationKey",UUID.randomUUID().toString())}
  val result=runCatching {runBlocking{api().claimCommand(arg("companyId"),"decide",payload)}}
  val error=result.exceptionOrNull();assertTrue("Expected permission failure",error is ApiException);assertEquals(403,(error as ApiException).status)
  assertEquals("submitted",detail()["status"]!!.jsonPrimitive.content)
 }
}
@RunWith(AndroidJUnit4::class)
class ClaimQuotaCorruptQaTest:QuotaIntegrityQaBase(){
 @Test fun supervisorSeesActionableErrorWithoutUnknownState(){
  login(arg("supervisorNumber"));openReview();approve()
  compose.waitUntil(90_000){runCatching {tag("claims-screen").performScrollToNode(hasText(text(R.string.claim_quota_integrity)));true}.getOrDefault(false)}
  compose.onNodeWithText(text(R.string.claim_quota_integrity)).assertIsDisplayed();compose.onAllNodesWithText(text(R.string.claim_copy_27)).assertCountEquals(0)
  assertEquals("submitted",detail()["status"]!!.jsonPrimitive.content)
  capture()
 }
}
@RunWith(AndroidJUnit4::class)
class ClaimQuotaRestoredQaTest:QuotaIntegrityQaBase(){
 @Test fun supervisorCanApproveAfterSyntheticEvidenceRestored(){
  compose.waitUntil(90_000){!model.state.value.loading&&!model.state.value.busy&&(model.state.value.boot!=null||model.state.value.error!=null)};assertNull(model.state.value.error);assertNotNull(model.state.value.boot)
  openReview();approve();compose.waitUntil(90_000){runCatching{detail()["status"]!!.jsonPrimitive.content=="approved"}.getOrDefault(false)}
 }
}
