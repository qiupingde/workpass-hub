package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** A dedicated local fixture owns these IDs; no search through the first page substitutes for an ID read. */
@RunWith(AndroidJUnit4::class)
class LiveConflictQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private fun tag(id: String) = compose.onNodeWithTag(id)
    private fun conflictRow(id: String) { tag("conflicts-list").performScrollToNode(hasTestTag(id)) }
    private fun company() = qa.arg("companyId")
    private fun reviewList() {
        // A bound reviewer's home may have off-screen action cards. Use the visible navigation tab.
        qa.nav("leave")
        if (compose.onAllNodesWithText(qa.text(R.string.leave_review)).fetchSemanticsNodes().isNotEmpty()) {
            qa.node(R.string.leave_review).performClick(); qa.idle()
        }
    }
    private fun reviewA() {
        reviewList()
        tag("leave-approve-${qa.arg("leaveA")}").performScrollTo().performClick()
        qa.node(R.string.leave_review_reason).performTextReplacement("Isolated conflict QA stage review")
        qa.node(R.string.confirm).performClick()
    }
    @Test fun summaryPermissionExactRecordsVoidAndApprovalRecovery() {
        assumeTrue(qa.args.getString("allowWrites") == "true" && qa.args.getString("conflicts") == "true")
        val leaveA = qa.arg("leaveA"); val timeA = qa.arg("timeA")
        val leaveB = qa.arg("leaveB"); val timeB = qa.arg("timeB")
        qa.login("reviewer")
        reviewList()
        tag("conflicts-leave-$leaveA").performScrollTo().performClick(); qa.idle()
        conflictRow("conflict-target-$timeA")
        tag("conflict-target-$timeA").assertExists(); tag("conflict-open-$timeA").assertDoesNotExist()
        qa.node(R.string.conflicts_summary_only).assertExists()
        val summary = runBlocking { qa.api().conflicts(company(), "leave", leaveA) }
        assertFalse(summary.items.single { it.id == timeA }.canOpenRecord)
        qa.screenshot("conflicts-reviewer-summary")
        tag("conflicts-back").performClick(); qa.idle()
        tag("leave-approve-$leaveA").performScrollTo().performClick()
        qa.node(R.string.leave_review_reason).performTextReplacement("Isolated first-stage review")
        qa.node(R.string.confirm).performClick(); qa.idle(); qa.logout()

        qa.login("hr"); reviewA()
        qa.waitFor(R.string.error_title)
        qa.screenshot("conflicts-final-approval-blocked")
        qa.node(R.string.ok).performClick(); qa.idle()
        val pending = runBlocking { qa.api().conflictLeave(company(), "review", leaveA)!! }
        assertEquals("pending", pending.status); assertEquals(2, pending.currentStep)
        tag("conflicts-leave-$leaveA").performScrollTo().performClick(); qa.idle()
        conflictRow("conflict-open-$timeA"); tag("conflict-open-$timeA").performClick(); qa.idle()
        tag("conflict-detail-$timeA").assertExists()
        assertEquals(timeA, runBlocking { qa.api().conflictTimesheet(company(), timeA) }?.id)
        qa.screenshot("conflicts-exact-timesheet")
        tag("conflict-void").performScrollTo().performClick()
        tag("conflict-confirm").assertIsNotEnabled()
        tag("conflict-action-reason").performTextReplacement("Isolated QA: recorded work is incorrect")
        tag("conflict-confirm").performClick(); qa.idle()
        assertEquals("void", runBlocking { qa.api().conflictTimesheet(company(), timeA) }?.status)
        tag("conflict-void").assertDoesNotExist()
        tag("conflicts-back").performClick(); qa.idle()
        qa.node(R.string.conflicts_empty).assertExists()
        assertEquals(0, runBlocking { qa.api().conflicts(company(), "leave", leaveA) }.total)
        qa.screenshot("conflicts-cleared")
        conflictRow("conflict-open-$leaveA"); tag("conflict-open-$leaveA").performClick(); qa.idle()
        tag("conflict-approve").performScrollTo().performClick()
        tag("conflict-action-reason").performTextReplacement("Isolated QA: erroneous timesheet voided")
        tag("conflict-confirm").performClick(); qa.idle()
        assertEquals("approved", runBlocking { qa.api().conflictLeave(company(), "review", leaveA) }?.status)
        qa.screenshot("conflicts-leave-approved")
        tag("conflicts-back").performClick(); qa.idle(); tag("conflicts-back").performClick(); qa.idle()

        qa.nav("time")
        compose.onNodeWithText(com.workpasshub.android.data.singaporeMonth()).performClick()
        qa.selectDate(java.time.LocalDate.parse(qa.arg("dateB"))); qa.idle()
        tag("conflicts-timesheet-$timeB").performScrollTo().performClick(); qa.idle()
        conflictRow("conflict-open-$leaveB"); tag("conflict-open-$leaveB").performClick(); qa.idle()
        tag("conflict-detail-$leaveB").assertExists()
        tag("conflict-approve").assertDoesNotExist()
        qa.node(R.string.leave_cancel).assertDoesNotExist()
        assertEquals("approved", runBlocking { qa.api().conflictLeave(company(), "review", leaveB) }?.status)
        qa.screenshot("conflicts-reverse-approved-leave")
        tag("conflicts-back").performClick(); qa.idle(); tag("conflicts-back").performClick(); qa.idle()
        qa.logout()
    }
}
