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

@RunWith(AndroidJUnit4::class)
class LiveWebClaimAndroidApprovalQaTest {
 @get:Rule val compose=createAndroidComposeRule<MainActivity>()
 private val qa by lazy { QaUi(compose) }
 private val model get()=compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] }
 private fun tag(s:String)=compose.onNodeWithTag(s)
 private fun idle()=compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
 private fun api():WorkPassApi { val app=compose.activity.application as WorkPassApplication;return WorkPassApi(app.sessionStore,BuildConfig.DEFAULT_SERVER_URL,true) }
 private fun login(number:String) {
  tag("login-employee-number").performTextReplacement(number);tag("login-password").performTextReplacement(qa.arg("password"));tag("login-password").performImeAction()
  compose.waitUntil(90_000) { !model.state.value.busy && !model.state.value.loading && (model.state.value.boot!=null || model.state.value.error!=null) };assertNull(model.state.value.error)
 }
 private fun detail()=runBlocking { api().claims(qa.arg("companyId"),"detail",mapOf("id" to qa.arg("claimId"))).jsonObject }
 @Test fun previouslyWebSubmittedReviewedClaimCanBeApprovedBySupervisorOnAndroid() {
  idle();if(model.tenantLogin.state.value.selected!=null)tag("login-change-company").performScrollTo().performClick()
  tag("login-company-search").performTextReplacement("JOURNEY2026");compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
  assertFalse(model.tenantLogin.state.value.searchFailed);tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
  login(qa.arg("employeeNumber"));assertEquals("employee",model.state.value.boot!!.membership!!.role)
  val submitted=detail();assertEquals("submitted",submitted["status"]!!.jsonPrimitive.content)
  val draft=submitted["draft"]!!.jsonObject;assertEquals(2,draft["receipts"]!!.jsonArray.size);assertTrue(draft["duplicateAcknowledgment"]!!.jsonPrimitive.content.isNotBlank())
  assertTrue(draft["receipts"]!!.jsonArray.all { it.jsonObject["attachmentIds"]!!.jsonArray.isNotEmpty() })
  val forbidden=runCatching { runBlocking { api().claims(qa.arg("companyId"),"review") } }.exceptionOrNull();assertTrue(forbidden is ApiException && forbidden.status==403)
  val active=model;compose.runOnIdle { active.signOut() };idle();login(qa.arg("supervisorNumber"));assertEquals("foreman",model.state.value.boot!!.membership!!.role)
  val review=runBlocking { api().claims(qa.arg("companyId"),"review").jsonArray };assertEquals(1,review.size);assertEquals(qa.arg("claimId"),review.single().jsonObject["id"]!!.jsonPrimitive.content)
  compose.runOnIdle { active.navigate(Destination.CLAIMS) }
  compose.waitUntil(90_000) { compose.onAllNodesWithText(compose.activity.getString(R.string.claim_copy_6)).fetchSemanticsNodes().isNotEmpty() }
  compose.onNodeWithText(compose.activity.getString(R.string.claim_copy_6)).performScrollTo().performClick()
  compose.waitUntil(90_000) { compose.onAllNodesWithText(compose.activity.getString(R.string.claim_copy_24)).fetchSemanticsNodes().isNotEmpty() }
  compose.onAllNodesWithText(compose.activity.getString(R.string.claim_copy_24)).onFirst().performScrollTo().performClick()
  compose.waitUntil(90_000) { compose.onAllNodes(hasText(compose.activity.getString(R.string.claim_copy_21)) and hasSetTextAction()).fetchSemanticsNodes().isNotEmpty() }
  compose.onNode(hasText(compose.activity.getString(R.string.claim_copy_21)) and hasSetTextAction()).performScrollTo().performTextReplacement("Synthetic supervisor review")
  compose.onNodeWithText(compose.activity.getString(R.string.claim_copy_19)).performScrollTo().performClick()
  compose.waitUntil(90_000) { runCatching { detail()["status"]?.jsonPrimitive?.content=="approved" }.getOrDefault(false) }
  val approved=detail();assertEquals("approved",approved["status"]!!.jsonPrimitive.content)
 }
}
