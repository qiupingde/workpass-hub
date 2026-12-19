package com.workpasshub.android
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.ui.Destination
import com.workpasshub.android.ui.WorkPassViewModel
import com.workpasshub.android.ui.payroll.PayrollDateDisplay
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
@RunWith(AndroidJUnit4::class)
class LiveLeaveInboxJourneyQaTest {
 @get:Rule val compose=createAndroidComposeRule<MainActivity>()
 private val qa by lazy { QaUi(compose) };private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
 private fun tag(s:String)=compose.onNodeWithTag(s)
 private fun ready(){compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy };assertNull(model.state.value.error)}
 private fun login(number:String){ready();if(model.tenantLogin.state.value.selected==null){tag("login-company-search").performTextReplacement("JOURNEY2026");compose.waitUntil(90_000){model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed};assertFalse(model.tenantLogin.state.value.searchFailed);tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()};tag("login-employee-number").performTextReplacement(number);tag("login-password").performTextReplacement(qa.arg("password"));tag("login-password").performImeAction();compose.waitUntil(90_000){!model.state.value.loading && !model.state.value.busy && (model.state.value.boot!=null || model.state.value.error!=null)};ready()}
 private fun logout(){compose.runOnIdle{model.signOut()};compose.waitUntil(90_000){compose.onAllNodesWithTag("login-employee-number").fetchSemanticsNodes().isNotEmpty()}}
 private fun inbox(){compose.runOnIdle{model.navigate(Destination.INBOX)};ready()}
 @Test fun notificationReadAndExactApprovalThenEmployeeResult(){
  login(qa.arg("worker"));compose.runOnIdle{model.newLeave()};ready();assertEquals(false,model.state.value.leaveConfiguration?.managed)
  val testDate=qa.args.getString("leaveDate") ?: "2026-11-19"; val testReason=qa.args.getString("reason") ?: "Synthetic inbox journey"
  compose.runOnIdle{val d=model.state.value.leaveDraft!!;model.updateLeave(d.copy(startOn=testDate,endOn=testDate,reason=testReason))}
  compose.waitUntil(90_000){model.state.value.leavePreviewFor==model.state.value.leaveDraft && model.state.value.leavePreview!=null};assertFalse(model.state.value.leavePreview!!.employmentEndConflict)
  tag("leave-submit").performScrollTo().assertIsEnabled().performClick();ready();compose.waitUntil(90_000){model.state.value.leavePage.items.any{it.reason==testReason}}
  val row=model.state.value.leavePage.items.single{it.reason==testReason};assertEquals("pending",row.status);logout()
  login(qa.arg("supervisor"));inbox();compose.waitUntil(90_000){model.state.value.inboxPage.items.any{it.kind=="leave"&&it.sourceId==row.id}}
  val note=model.state.value.inboxPage.items.single{it.kind=="leave"&&it.sourceId==row.id};assertNull(note.readAt)
  qa.args.getString("expectedZone")?.let { expected -> assertEquals(expected,model.state.value.boot?.company?.timezone) }
  val reviewTime=PayrollDateDisplay.instant(note.createdAt,model.state.value.boot!!.company!!.timezone)!!
  compose.onNode(hasScrollToIndexAction()).performScrollToNode(hasTestTag("inbox-timestamp-${note.id}")) // lazy inbox: compose the row first
  tag("inbox-timestamp-${note.id}").performScrollTo().assertTextEquals(reviewTime)
  compose.onNode(hasText(qa.text(R.string.inbox_mark_read)) and hasAnyAncestor(hasTestTag("inbox-${note.id}"))).performScrollTo().performClick();ready()
  assertNotNull(model.state.value.inboxPage.items.single{it.id==note.id}.readAt);qa.screenshot("notification-read")
  compose.onNode(hasText(qa.text(R.string.leave_open)) and hasAnyAncestor(hasTestTag("inbox-${note.id}"))).performScrollTo().performClick();ready()
  assertEquals(row.id,model.state.value.leaveRequestId);assertEquals("pending",model.state.value.leavePage.items.single().status)
  tag("leave-approve-${row.id}").performScrollTo().performClick();qa.node(R.string.leave_review_reason).performTextReplacement("Synthetic review");qa.node(R.string.confirm).performClick();ready()
  compose.waitUntil(90_000){model.state.value.leavePage.items.any{it.id==row.id&&it.status=="approved"}};logout()
  login(qa.arg("worker"));inbox();compose.waitUntil(90_000){model.state.value.inboxPage.items.any{it.kind=="leave"&&it.sourceId==row.id}}
  val done=model.state.value.inboxPage.items.single{it.kind=="leave"&&it.sourceId==row.id}
  val resultTime=PayrollDateDisplay.instant(done.createdAt,model.state.value.boot!!.company!!.timezone)!!
  compose.onNode(hasScrollToIndexAction()).performScrollToNode(hasTestTag("inbox-timestamp-${done.id}")) // lazy inbox: compose the row first
  tag("inbox-timestamp-${done.id}").performScrollTo().assertTextEquals(resultTime)
  compose.onNode(hasText(qa.text(R.string.leave_open)) and hasAnyAncestor(hasTestTag("inbox-${done.id}"))).performScrollTo().performClick();ready()
  assertEquals(row.id,model.state.value.leaveRequestId);assertEquals("approved",model.state.value.leavePage.items.single().status);qa.screenshot("notification-employee-approved")
 }
}
