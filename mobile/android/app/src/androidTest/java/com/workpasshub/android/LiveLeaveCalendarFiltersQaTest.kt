package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.semantics.SemanticsProperties
import com.workpasshub.android.ui.payroll.PayrollDateDisplay
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.data.ApiException
import com.workpasshub.android.data.WorkPassApi
import com.workpasshub.android.ui.WorkPassViewModel
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class LiveLeaveCalendarFiltersQaTest {
 @get:Rule val compose=createAndroidComposeRule<MainActivity>()
 private val qa by lazy { QaUi(compose) }
 private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
 private fun tag(name:String)=compose.onNodeWithTag(name)
 private fun ready() { compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }; assertNull("Operation error",model.state.value.error) }
 private fun login(number:String) {
  tag("login-employee-number").performTextReplacement(number);tag("login-password").performTextReplacement(qa.arg("password"));tag("login-password").performImeAction()
  compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot!=null || model.state.value.error!=null) };ready()
 }
 private fun calendar() {
  compose.runOnIdle { model.openLeaves() };ready()
  tag("leave-tab-calendar").performClick();ready()
  compose.runOnIdle { model.setLeaveCalendarMonth("2026-11") };ready()
  compose.waitUntil(90_000) { model.state.value.leaveCalendar?.month == "2026-11" }
 }
 private fun clickFilter(tagName:String) {
  tag("leave-calendar-list").performScrollToNode(hasTestTag(tagName));tag(tagName).performClick()
  compose.waitUntil(90_000) { !model.state.value.loading && model.state.value.leaveCalendar != null };ready()
 }
 @Test fun hrTeamDatesAndTypeThenEmployeeCannotSeeTeams() {
  if(model.tenantLogin.state.value.selected!=null)tag("login-change-company").performScrollTo().performClick()
  tag("login-company-search").performTextReplacement("JOURNEY2026")
  compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
  assertFalse(model.tenantLogin.state.value.searchFailed);tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
  login("HR-1001");assertEquals("hr",model.state.value.boot!!.membership!!.role);calendar()
  assertEquals(setOf("qa-sick","qa-annual"), model.state.value.leaveCalendar!!.items.map { it.id }.toSet())
  clickFilter("leave-calendar-team-qa-filter-team-a")
  val item=model.state.value.leaveCalendar!!.items.single();assertEquals("qa-sick",item.id)
  assertFalse(item.covers("2026-11-04"));assertTrue(item.covers("2026-11-05"));assertFalse(item.covers("2026-11-06"))
  for ((date,count) in listOf("2026-11-04" to 0,"2026-11-05" to 1,"2026-11-06" to 0)) {
   val day="leave-date-$date";tag("leave-calendar-list").performScrollToNode(hasTestTag(day))
   val description=compose.activity.getString(R.string.leave_calendar_day,PayrollDateDisplay.date(date),count)
   tag(day).assert(SemanticsMatcher.expectValue(SemanticsProperties.ContentDescription,listOf(description)))
  }
  qa.screenshot("calendar-grid-en")
  qa.nav("profile");tag("language-settings").performScrollTo().performClick();tag("language-option-zh").performScrollTo().performClick();tag("language-apply").performClick()
  compose.waitUntil(30_000) { compose.activity.resources.configuration.locales[0].language == "zh" };ready();qa.nav("leave");calendar()
  assertEquals("qa-filter-team-a",model.state.value.leaveCalendarTeamId)
  for ((date,count) in listOf("2026-11-04" to 0,"2026-11-05" to 1,"2026-11-06" to 0)) {
   val day="leave-date-$date";tag("leave-calendar-list").performScrollToNode(hasTestTag(day))
   val description=compose.activity.getString(R.string.leave_calendar_day,PayrollDateDisplay.date(date),count)
   tag(day).assert(SemanticsMatcher.expectValue(SemanticsProperties.ContentDescription,listOf(description)))
  }
  tag("language-apply").assertDoesNotExist(); Thread.sleep(2000); qa.screenshot("calendar-grid-zh-stable")
  clickFilter("leave-calendar-type-annual");assertTrue(model.state.value.leaveCalendar!!.items.isEmpty())
  clickFilter("leave-calendar-type-sick");assertEquals("qa-sick",model.state.value.leaveCalendar!!.items.single().id)
  compose.onNodeWithText("业务动线演练公司（虚构）").performClick()
  compose.onNodeWithText("Synthetic Calendar Tenant B").performClick();ready()
  assertEquals(qa.arg("secondCompanyId"),model.state.value.boot!!.company!!.id)
  assertEquals("",model.state.value.leaveCalendarType);assertEquals("",model.state.value.leaveCalendarTeamId);assertNull(model.state.value.leaveCalendar)
  calendar();assertTrue(model.state.value.leaveCalendar!!.items.isEmpty());assertTrue(model.state.value.leaveCalendar!!.teams.orEmpty().isEmpty())
  compose.onNodeWithText("Synthetic Calendar Tenant B").performClick()
  compose.onNodeWithText("业务动线演练公司（虚构）").performClick();ready();calendar()
  assertEquals("",model.state.value.leaveCalendarType);assertEquals("",model.state.value.leaveCalendarTeamId)
  assertEquals(setOf("qa-sick","qa-annual"),model.state.value.leaveCalendar!!.items.map { it.id }.toSet())
  clickFilter("leave-calendar-team-qa-filter-team-a");clickFilter("leave-calendar-type-sick")
  clickFilter("leave-calendar-team-all");assertEquals("qa-sick",model.state.value.leaveCalendar!!.items.single().id)
  qa.logout();compose.waitUntil(90_000) { compose.onAllNodesWithTag("login-employee-number").fetchSemanticsNodes().isNotEmpty() }
  login("WK-1001");assertEquals("employee",model.state.value.boot!!.membership!!.role);calendar()
  assertEquals("",model.state.value.leaveCalendarType);assertEquals("",model.state.value.leaveCalendarTeamId)
  assertNull(model.state.value.leaveCalendar!!.teams)
  tag("leave-calendar-list").performScrollToNode(hasTestTag("leave-calendar-type-all"));tag("leave-calendar-team-qa-filter-team-a").assertDoesNotExist()
  val api=WorkPassApi((compose.activity.application as WorkPassApplication).sessionStore,BuildConfig.DEFAULT_SERVER_URL,true)
  val denied=runCatching { runBlocking { api.leaveCalendar(qa.arg("companyId"),"2026-11",teamId="qa-filter-team-a") } }.exceptionOrNull()
  assertTrue("employee team filter should return 403: $denied",denied is ApiException && denied.status==403)
  qa.screenshot("calendar-employee-no-team-directory")
 }
}
