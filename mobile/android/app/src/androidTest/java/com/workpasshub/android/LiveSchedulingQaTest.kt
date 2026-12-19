package com.workpasshub.android

import android.view.View
import android.widget.TimePicker
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.espresso.Espresso.onView
import androidx.test.espresso.UiController
import androidx.test.espresso.ViewAction
import androidx.test.espresso.action.ViewActions.click
import androidx.test.espresso.matcher.ViewMatchers.*
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.data.*
import kotlinx.coroutines.runBlocking
import org.hamcrest.Matcher
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.time.LocalDate

/** M2-A real local API, preseeded isolated company; this suite never saves payroll, time or snapshots. */
@RunWith(AndroidJUnit4::class)
class LiveSchedulingQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private fun tag(value: String) = compose.onNodeWithTag(value)
    private fun scroll(container: String, matcher: SemanticsMatcher) { tag(container).performScrollToNode(matcher) }
    private fun clickTag(value: String, simulation: Boolean = false) {
        scroll(if (simulation) "schedule-simulation-list" else "schedule-list", hasTestTag(value)); tag(value).performClick(); qa.idle()
    }
    private fun open() {
        scroll("home-list", hasText(qa.text(R.string.schedule_title)))
        qa.node(R.string.schedule_title).performClick(); qa.idle()
    }
    private fun month(value: String) {
        // The picker starts on the company-local month; select a deterministic isolated fixture month.
        scroll("schedule-list", hasText(singaporeMonth()))
        compose.onNodeWithText(singaporeMonth()).performClick(); qa.selectDate(LocalDate.parse("$value-01")); qa.idle()
    }
    private fun moment(tagValue: String, date: String, hour: Int, minute: Int) {
        scroll("schedule-simulation-list", hasTestTag(tagValue)); tag(tagValue).performClick()
        qa.selectDate(LocalDate.parse(date))
        onView(isAssignableFrom(TimePicker::class.java)).perform(object : ViewAction {
            override fun getDescription() = "Set isolated simulation clock time"
            override fun getConstraints(): Matcher<View> = isAssignableFrom(TimePicker::class.java)
            override fun perform(controller: UiController, view: View) { (view as TimePicker).hour = hour; view.minute = minute; controller.loopMainThreadUntilIdle() }
        })
        onView(withId(android.R.id.button1)).perform(click()); qa.idle()
    }
    private fun calculate() { clickTag("schedule-calculate", true); scroll("schedule-simulation-list", hasTestTag("schedule-preview")) }
    private fun bucket(name: Int, before: Int, after: Int) {
        tag("schedule-raw-$name").assertTextEquals(compose.activity.getString(R.string.leave_duration_minutes, before))
        tag("schedule-rounded-$name").assertTextEquals(compose.activity.getString(R.string.leave_duration_minutes, after))
    }
    @Test fun ownVersionsCrossNightSimulationAndForemanScope() {
        assumeTrue(qa.args.getString("scheduling") == "true")
        qa.login(); open(); month("2026-11")
        tag("schedule-team").assertDoesNotExist()
        clickTag("schedule-date-2026-11-03")
        scroll("schedule-list", hasTestTag("schedule-day-details"))
        compose.onNodeWithText(compose.activity.getString(R.string.schedule_rule_version, "Learning day shift", 1)).assertExists()
        qa.screenshot("m2a-day-version-one")
        clickTag("schedule-simulate"); calculate()
        qa.node(R.string.schedule_status_blocked).assertExists(); qa.node(R.string.schedule_code_missing_observations).assertExists()
        tag("schedule-raw-${R.string.schedule_normal}").assertDoesNotExist(); qa.screenshot("m2a-empty-blocked")
        clickTag("schedule-use-plan", true)
        tag("schedule-preview").assertDoesNotExist()
        moment("schedule-observed-0-start", "2026-11-03", 8, 44)
        moment("schedule-observed-0-end", "2026-11-03", 18, 16)
        clickTag("schedule-confirm-early", true); clickTag("schedule-confirm-late", true); calculate()
        qa.node(R.string.schedule_status_ready).assertExists()
        bucket(R.string.schedule_normal, 480, 480); bucket(R.string.schedule_early_ot, 16, 15); bucket(R.string.schedule_late_ot, 16, 15)
        compose.onNodeWithText(compose.activity.getString(R.string.leave_duration_minutes, -2)).assertExists()
        qa.screenshot("m2a-day-rounding")
        clickTag("schedule-confirm-late", true); tag("schedule-preview").assertDoesNotExist()
        calculate(); bucket(R.string.schedule_late_ot, 0, 0); bucket(R.string.schedule_unconfirmed_late, 16, 16)
        qa.screenshot("m2a-unconfirmed-late")
        tag("schedule-back").performClick(); qa.idle(); tag("schedule-preview").assertDoesNotExist()
        clickTag("schedule-date-2026-11-07"); scroll("schedule-list", hasTestTag("schedule-day-details"))
        compose.onNode(hasText(qa.text(R.string.schedule_holiday), substring = true)).assertExists(); qa.screenshot("m2a-holiday-day")
        clickTag("schedule-date-2026-11-08"); scroll("schedule-list", hasTestTag("schedule-day-details")); qa.node(R.string.schedule_rest).assertExists()
        clickTag("schedule-date-2026-11-16"); scroll("schedule-list", hasTestTag("schedule-day-details"))
        compose.onNodeWithText("2026-11-16 22:00 → 2026-11-17 06:00").assertExists()
        compose.onNodeWithText("2026-11-16 23:30 → 2026-11-17 00:00").assertExists()
        compose.onNodeWithText("2026-11-17 02:00 → 2026-11-17 02:15").assertExists(); qa.screenshot("m2a-night-dates")
        clickTag("schedule-simulate"); clickTag("schedule-use-plan", true); calculate()
        bucket(R.string.schedule_normal, 90, 90); bucket(R.string.schedule_holiday_minutes, 345, 345); bucket(R.string.schedule_break_minutes, 45, 45)
        qa.screenshot("m2a-night-holiday-split")
        tag("schedule-back").performClick(); qa.idle()
        scroll("schedule-list", hasContentDescription(qa.text(R.string.next_month))); compose.onNodeWithContentDescription(qa.text(R.string.next_month)).performClick(); qa.idle()
        compose.onNodeWithText("2026-12").assertExists(); scroll("schedule-list", hasText(qa.text(R.string.schedule_unassigned))); qa.node(R.string.schedule_unassigned).assertExists(); tag("schedule-simulate").assertDoesNotExist(); qa.screenshot("m2a-unassigned")
        scroll("schedule-list", hasContentDescription(qa.text(R.string.previous_month))); compose.onNodeWithContentDescription(qa.text(R.string.previous_month)).performClick(); qa.idle(); compose.onNodeWithText("2026-11").assertExists()
        tag("schedule-back").performClick(); qa.idle()
        val other = runBlocking { qa.api().bootstrap(qa.arg("companyId")).companies.first { it.id != qa.arg("companyId") } }
        qa.selectCompany(other.name); tag("schedule-preview").assertDoesNotExist(); qa.selectCompany(qa.arg("companyName")); qa.logout()

        qa.login("reviewer"); open(); month("2026-11")
        clickTag("schedule-team"); clickTag("schedule-person")
        val person = runBlocking { qa.api().schedulePeople(qa.arg("companyId"), "2026-11").items.single { it.id == qa.arg("personId") } }
        compose.onNodeWithText("${person.name} · ${person.personCode}").performClick(); qa.idle()
        clickTag("schedule-date-2026-11-15"); scroll("schedule-list", hasTestTag("schedule-simulate")); tag("schedule-simulate").assertIsEnabled()
        clickTag("schedule-date-2026-11-16"); scroll("schedule-list", hasText(qa.text(R.string.schedule_outside_scope))); qa.node(R.string.schedule_outside_scope).assertExists(); tag("schedule-simulate").assertDoesNotExist()
        compose.onNodeWithText("2026-11-16 22:00 → 2026-11-17 06:00").assertDoesNotExist(); qa.screenshot("m2a-foreman-scope")
        val scoped = runBlocking { qa.api().scheduleMonth(qa.arg("companyId"), person.id, "2026-11") }
        assertEquals("scheduled", scoped.days[14].status); assertEquals("outside_scope", scoped.days[15].status); assertNull(scoped.days[15].rule)
        tag("schedule-back").performClick(); qa.idle(); qa.logout()
    }
}
