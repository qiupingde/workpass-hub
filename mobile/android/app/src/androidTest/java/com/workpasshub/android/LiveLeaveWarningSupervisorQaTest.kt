package com.workpasshub.android
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.ui.WorkPassViewModel
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
@RunWith(AndroidJUnit4::class)
class LiveLeaveWarningSupervisorQaTest {
 @get:Rule val compose=createAndroidComposeRule<MainActivity>()
 private val qa by lazy { QaUi(compose) }; private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
 private fun tag(s:String)=compose.onNodeWithTag(s)
 @Test fun independentSupervisorApprovesWarnedApplication() {
  compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
  if(model.tenantLogin.state.value.selected!=null) tag("login-change-company").performScrollTo().performClick()
  tag("login-company-search").performTextReplacement(qa.arg("companyCode"))
  compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed };assertFalse(model.tenantLogin.state.value.searchFailed)
  tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
  tag("login-employee-number").performTextReplacement(qa.arg("employeeNumber"));tag("login-password").performTextReplacement(qa.arg("password"));tag("login-password").performImeAction()
  compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot!=null || model.state.value.error!=null) };assertNull(model.state.value.error)
  compose.runOnIdle { model.openLeaves("review") }
  compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.leavePage.items.any { it.reason=="Synthetic warning acceptance" } || model.state.value.error!=null) };assertNull(model.state.value.error)
  val row=model.state.value.leavePage.items.single { it.reason=="Synthetic warning acceptance" };assertTrue(row.canReview);assertEquals("pending",row.status)
  tag("leave-approve-${row.id}").performScrollTo().performClick();qa.node(R.string.leave_review_reason).performTextReplacement("Synthetic supervisor approval");qa.node(R.string.confirm).performClick()
  compose.waitUntil(90_000) { !model.state.value.busy && (model.state.value.leavePage.items.any { it.id==row.id && it.status=="approved" } || model.state.value.error!=null) };assertNull(model.state.value.error)
  qa.screenshot("warning-supervisor-approved")
 }
}
