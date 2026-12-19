package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.lifecycle.ViewModelProvider
import com.workpasshub.android.ui.WorkPassViewModel
import com.workpasshub.android.data.singaporeMonth
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.time.LocalDate

/** Real local API only. Requires an isolated company with a funded, three-unit, two-stage policy. */
@RunWith(AndroidJUnit4::class)
class LiveManagedLeaveQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private fun submitAndReturn() {
        tag("leave-submit").performScrollTo().performClick()
        compose.waitUntil(60_000) { model.entitlementController.state.value?.leave != null && model.entitlementController.state.value?.loading == false }
        assertNull(model.entitlementController.state.value!!.error);assertNull(model.entitlementController.state.value!!.pending)
        qa.screenshot("managed-committed-receipt")
        compose.onNodeWithContentDescription(qa.text(R.string.back)).performClick();qa.waitFor(R.string.leave_title);qa.idle();compose.waitUntil(15_000) { model.state.value.message == null }
    }
    private fun tag(value: String) = compose.onNodeWithTag(value)
    private fun preview() {
        tag("leave-preview").performScrollTo().performClick(); qa.idle()
        qa.node(R.string.leave_preview_title).assertExists()
    }
    private fun openDraft(date: LocalDate, reason: String) {
        tag("leave-tab-requests").performClick(); qa.idle()
        qa.node(R.string.leave_new).performScrollTo().performClick(); qa.idle()
        tag("leave-policy").performClick()
        compose.onNodeWithText(qa.arg("managedPolicyName")).performClick()
        tag("leave-start").performClick(); qa.selectDate(date)
        qa.node(R.string.leave_reason).performTextReplacement(reason)
    }
    private fun requestByReason(reason: String) = runBlocking { qa.api().leaves(qa.arg("companyId"), "mine").items.single { it.reason == reason } }
    private fun balance(policyId: String, year: Int) = runBlocking { qa.api().leaveBalances(qa.arg("companyId"), year).items.single { it.policyId == policyId } }
    private fun approve(id: String, role: String, reason: String) {
        qa.login(role)
        // The first reviewer may be an employee or finance member; this entry depends on canReview.
        tag("home-list").performScrollToNode(hasText(qa.text(R.string.leave_review))); qa.node(R.string.leave_review).performClick(); qa.idle()
        compose.onNode(hasScrollToIndexAction()).performScrollToNode(hasTestTag("leave-approve-$id")); tag("leave-approve-$id").performScrollTo().performClick()
        qa.node(R.string.leave_review_reason).performTextReplacement(reason)
        qa.node(R.string.confirm).performClick(); qa.idle()
        qa.screenshot("managed-leave-$role")
        qa.logout()
    }

    @Test fun policyPreviewWithdrawalStagesBalancesAndPrivateCalendar() {
        assumeTrue(qa.args.getString("allowWrites") == "true" && qa.args.getString("managedLeave") == "true")
        val date = LocalDate.parse(qa.arg("managedLeaveDate"))
        val marker = System.currentTimeMillis()
        val cancelledReason = "Isolated Android half-day withdrawal $marker"
        val approvedReason = "Isolated Android hourly approval $marker"
        if(compose.onAllNodesWithTag("nav-profile").fetchSemanticsNodes().isNotEmpty()) qa.logout()
        qa.login()
        val configuration = runBlocking { qa.api().leaveConfiguration(qa.arg("companyId")) }
        assertTrue(configuration.managed)
        val policy = configuration.availablePolicies.single { it.definition.name == qa.arg("managedPolicyName") }
        assertTrue(policy.definition.allowedUnits.containsAll(listOf("day", "half_day", "hours")))
        val before = balance(policy.id, date.year)
        qa.nav("leave")
        tag("leave-tab-balances").performClick(); qa.idle()
        tag("leave-balance-${policy.id}").assertExists(); qa.screenshot("managed-balances-before")
        openDraft(date, cancelledReason)
        preview(); tag("leave-submit").assertIsEnabled()
        tag("leave-unit-half_day").performScrollTo().performClick()
        tag("leave-submit").performScrollTo().assertIsNotEnabled()
        preview(); qa.screenshot("managed-half-preview")
        submitAndReturn()
        val half = requestByReason(cancelledReason)
        assertEquals("pending", half.status); assertEquals("half_day", half.unit)
        assertEquals(before.reservedMinutes + half.durationMinutes!!, balance(policy.id, date.year).reservedMinutes)
        tag("leave-cancel-${half.id}").performScrollTo().performClick(); qa.node(R.string.confirm).performClick(); qa.idle()
        assertEquals("cancelled", requestByReason(cancelledReason).status)
        assertEquals(before.availableMinutes, balance(policy.id, date.year).availableMinutes)

        openDraft(date, approvedReason)
        tag("leave-unit-hours").performScrollTo().performClick()
        preview(); submitAndReturn()
        val hours = requestByReason(approvedReason)
        assertEquals(2, hours.stepCount); assertEquals(1, hours.currentStep)
        assertEquals("hours", hours.unit)
        assertEquals(before.usedMinutes, balance(policy.id, date.year).usedMinutes)
        qa.logout()
        approve(hours.id, "firstReviewer", "Dedicated first-stage QA approval")
        qa.login()
        val intermediate = requestByReason(approvedReason)
        assertEquals("pending", intermediate.status); assertEquals(2, intermediate.currentStep)
        assertEquals(before.usedMinutes, balance(policy.id, date.year).usedMinutes)
        qa.logout()
        approve(hours.id, "hr", "Dedicated final-stage QA approval")
        qa.login()
        val completed = requestByReason(approvedReason)
        assertEquals("approved", completed.status)
        val after = balance(policy.id, date.year)
        assertEquals(before.usedMinutes + hours.durationMinutes!!, after.usedMinutes)
        assertEquals(before.reservedMinutes, after.reservedMinutes)
        qa.nav("leave")
        compose.onAllNodesWithText(qa.text(R.string.leave_history)).onFirst().performScrollTo().performClick()
        compose.onNodeWithText("Dedicated first-stage QA approval").assertExists()
        qa.screenshot("managed-final-history")
        tag("leave-tab-calendar").performClick(); qa.idle()
        compose.onNodeWithText(com.workpasshub.android.ui.payroll.PayrollDateDisplay.month(singaporeMonth())!!).performClick(); qa.selectDate(date.withDayOfMonth(1)); qa.idle()
        tag("leave-date-$date").performClick()
        val selectedLabel = compose.activity.getString(R.string.leave_calendar_selected, com.workpasshub.android.ui.payroll.PayrollDateDisplay.date(date.toString()))
        tag("leave-calendar-list").performScrollToNode(hasText(selectedLabel))
        compose.onNodeWithText(selectedLabel).assertExists()
        val currentMonth = runBlocking { qa.api().leaveCalendar(qa.arg("companyId"), date.toString().take(7)) }
        assertTrue(currentMonth.items.any { it.id == hours.id })
        // LazyColumn only composes visible rows; scroll the container to materialize the matching row.
        tag("leave-calendar-list").performScrollToNode(hasTestTag("leave-calendar-${hours.id}"))
        tag("leave-calendar-${hours.id}").assertExists()
        compose.onNodeWithText(approvedReason).assertDoesNotExist()
        compose.onNodeWithText(cancelledReason).assertDoesNotExist()
        qa.screenshot("managed-private-calendar")
        tag("leave-tab-balances").performClick(); qa.idle(); qa.screenshot("managed-balances-after")
        qa.logout()
    }
}
