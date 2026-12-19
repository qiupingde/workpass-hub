package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.data.WorkPassApi
import com.workpasshub.android.ui.WorkPassViewModel
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class LiveRevocationInboxQaTest {
 @get:Rule val compose=createAndroidComposeRule<MainActivity>()
 private val qa by lazy { QaUi(compose) }
 private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
 private val c get()=model.entitlementController
 private fun tag(s:String)=compose.onNodeWithTag(s)
 private fun ready() { compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy };assertNull(model.state.value.error) }
 private fun entReady() { compose.waitUntil(90_000) { c.state.value!=null && !c.state.value!!.loading };assertNull(c.state.value!!.error) }
 private fun api()=WorkPassApi((compose.activity.application as WorkPassApplication).sessionStore,BuildConfig.DEFAULT_SERVER_URL,true)
 private fun login(number:String) {
  Thread.sleep(11_000)
  if(model.tenantLogin.state.value.selected==null){tag("login-company-search").performTextReplacement("JOURNEY2026");compose.waitUntil(90_000){model.tenantLogin.state.value.searched||model.tenantLogin.state.value.searchFailed};assertFalse(model.tenantLogin.state.value.searchFailed);tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()}
  tag("login-employee-number").performTextReplacement(number);tag("login-password").performTextReplacement(qa.arg("password"));tag("login-password").performImeAction();compose.waitUntil(90_000){!model.state.value.loading&&!model.state.value.busy&&(model.state.value.boot!=null||model.state.value.error!=null)};ready()
 }
 private fun closeEntitlements() { compose.onNodeWithContentDescription(qa.text(R.string.inline_back_5db5cac5)).performClick();compose.waitUntil(90_000){c.state.value==null};ready() }
 private fun confirm(tagName:String) { tag("entitlement-screen").performScrollToNode(hasTestTag(tagName));tag(tagName).performClick();tag("entitlement-action-reason").performTextReplacement("Synthetic UI revocation reason");tag("entitlement-action-confirm").performClick();entReady() }
 private fun inbox(){qa.inbox();ready()}
 private fun find(id:String)=runBlocking{api().inbox(qa.arg("companyId")).items.find{it.sourceType=="leave_revocation"&&it.sourceId==id}}
 private fun openNotice(noticeId:String){compose.onNode(hasText(qa.text(R.string.leave_open)) and hasAnyAncestor(hasTestTag("inbox-$noticeId"))).performScrollTo().performClick();entReady()}
 @Test fun applicantRequestsHrReviewsAndApplicantOpensResult() {
  if(model.tenantLogin.state.value.selected!=null)tag("login-change-company").performScrollTo().performClick()
  login("WK-1001");qa.nav("leave");ready();compose.waitUntil(90_000){model.state.value.leavePage.items.any{it.id==qa.arg("requestId")}}
  val initial=model.state.value.leavePage.items.single{it.id==qa.arg("requestId")};assertEquals("approved",initial.status);assertTrue(initial.canRequestRevocation)
  tag("leave-revocation-${initial.id}").performScrollTo().performClick();entReady();confirm("entitlement-request-revocation")
  val rid=c.state.value!!.revocation!!.id;assertEquals("pending",c.state.value!!.revocation!!.status);qa.screenshot("revocation-requested")
  closeEntitlements();qa.logout();login("WK-2002");inbox();assertNull(find(rid));qa.logout();login("HR-1001");inbox()
  val pending=find(rid);assertNotNull(pending);assertEquals("pending",pending!!.data["status"]!!.jsonPrimitive.contentOrNull)
  assertFalse(pending.toString().contains("Synthetic UI revocation reason"))
  val cross=runBlocking { api().inbox(qa.arg("secondCompanyId")) };assertFalse(cross.items.any { it.sourceType=="leave_revocation"&&it.sourceId==rid })
  compose.onNode(hasScrollToIndexAction()).performScrollToNode(hasTestTag("inbox-${pending.id}"));tag("inbox-${pending.id}").assertExists();qa.screenshot("revocation-review-inbox")
  openNotice(pending.id);assertEquals(rid,c.state.value!!.revocation!!.id);assertTrue(c.state.value!!.revocation!!.canReview)
  confirm("entitlement-revocation-approve");assertEquals("approved",c.state.value!!.revocation!!.status);qa.screenshot("revocation-reviewed")
  closeEntitlements();inbox();assertNull(find(rid));qa.logout();login("WK-1001");inbox()
  val result=find(rid);assertNotNull(result);assertEquals("approved",result!!.data["status"]!!.jsonPrimitive.contentOrNull)
  compose.onNode(hasScrollToIndexAction()).performScrollToNode(hasTestTag("inbox-${result.id}"));tag("inbox-${result.id}").assertExists();qa.screenshot("revocation-result-inbox")
  openNotice(result.id);assertEquals(rid,c.state.value!!.revocation!!.id);assertEquals("approved",c.state.value!!.revocation!!.status);qa.screenshot("revocation-result-detail")
 }
}
