package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.data.singaporeToday
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.time.LocalDate
import java.time.YearMonth

@RunWith(AndroidJUnit4::class)
class LiveTimeQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    @Test fun foremanRecordsSubmitsHrReturnsThenApprovesEmployeeReads() {
        val ui=QaUi(compose); assumeTrue(ui.args.getString("allowWrites")=="true")
        val remark="QA native time ${System.currentTimeMillis()}"
        if(compose.onAllNodesWithTag("nav-profile").fetchSemanticsNodes().isNotEmpty()) ui.logout()
        ui.login("foreman"); ui.nav("time")
        // One Singapore business date drives both the draft date and the month lookup, whatever the device timezone.
        val today=LocalDate.parse(singaporeToday()); val month=YearMonth.from(today).toString()
        val used=runBlocking {ui.api().timesheets(ui.arg("companyId"),month).items.map{it.date}.toSet()}
        val date=(1..today.dayOfMonth).map{today.withDayOfMonth(it)}.firstOrNull{it.toString() !in used}
        assumeTrue("Every Singapore date up to today already has a timesheet in $month", date!=null)
        ui.node(R.string.record_time).performClick(); ui.waitFor(R.string.new_timesheet); ui.idle()
        compose.onNode(hasText(ui.text(R.string.date),substring=true) and hasClickAction()).performClick();ui.selectDate(date!!);ui.idle()
        ui.node(R.string.choose_worker).performClick()
        compose.onNode(hasText(ui.arg("personName"),substring=true) and hasClickAction()).performClick()
        ui.node(R.string.choose_site).performClick(); compose.onNodeWithText(ui.arg("siteName")).performClick()
        ui.node(R.string.remark).performScrollTo().performTextReplacement(remark)
        ui.node(R.string.save_draft).performScrollTo().performClick(); ui.idle()
        fun row()=runBlocking { ui.api().timesheets(ui.arg("companyId"),month).items.single { it.remark==remark } }
        var record=row(); assertEquals("draft",record.status); assertEquals(480,record.normalMinutes)
        fun action(label: Int) {
            compose.waitUntil(15_000) { compose.onAllNodesWithText(ui.text(R.string.action_saved)).fetchSemanticsNodes().isEmpty() }
            val matcher = when(label){R.string.submit -> hasTestTag("time-submit-${record.id}");R.string.approve -> hasTestTag("time-approve-${record.id}");else -> hasText(ui.text(label)) and hasAnyAncestor(hasTestTag("time-${record.id}"))}
            compose.onNodeWithTag("time-list").performScrollToNode(matcher)
            val actionNode=compose.onNode(matcher); actionNode.assertIsDisplayed();compose.waitForIdle();ui.screenshot("time-action-$label-visible");actionNode.performClick()
            if(label!=R.string.edit) ui.waitFor(R.string.ok)
        }
        action(R.string.submit); ui.node(R.string.ok).performClick(); ui.idle(); assertEquals("submitted",row().status); ui.screenshot("time-submitted")
        ui.logout(); ui.login("hr"); ui.nav("time")
        action(R.string.reject)
        compose.onNode(hasText(ui.text(R.string.rejection_reason)) and hasSetTextAction()).performTextReplacement("QA return: confirm minutes")
        ui.node(R.string.ok).performClick(); ui.idle(); assertEquals("rejected",row().status); ui.screenshot("time-returned")
        ui.logout(); ui.login("foreman"); ui.nav("time"); action(R.string.edit); ui.idle()
        ui.node(R.string.save_draft).performScrollTo().performClick(); ui.idle(); record=row(); assertEquals("draft",record.status)
        action(R.string.submit); ui.node(R.string.ok).performClick(); ui.idle()
        ui.logout(); ui.login("hr"); ui.nav("time"); action(R.string.approve); ui.node(R.string.ok).performClick(); ui.idle(); assertEquals("approved",row().status)
        ui.logout(); ui.login(); ui.nav("time")
        compose.onNodeWithText(remark).assertExists(); ui.node(R.string.edit).assertDoesNotExist(); ui.node(R.string.approve).assertDoesNotExist()
        assertEquals("approved",row().status); ui.screenshot("employee-approved-time"); ui.logout()
    }
}
