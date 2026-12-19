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
class LiveTeamNameTranslationQaTest {
 @get:Rule val compose = createAndroidComposeRule<MainActivity>()
 private val qa by lazy { QaUi(compose) }
 private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
 private fun tag(name:String)=compose.onNodeWithTag(name)
 private fun ready() { compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }; assertNull("Operation error",model.state.value.error) }
 private fun calendar() {
  compose.runOnIdle { model.openLeaves() }; ready()
  tag("leave-tab-calendar").performClick(); ready()
  compose.runOnIdle { model.setLeaveCalendarMonth("2026-11") }; ready()
  compose.waitUntil(90_000) { model.state.value.leaveCalendar?.month == "2026-11" }
 }
 @Test fun hrCalendarShowsTenantTeamNamesInEnglishChineseAndFallback() {
  if(model.tenantLogin.state.value.selected!=null) tag("login-change-company").performScrollTo().performClick()
  tag("login-company-search").performTextReplacement("JOURNEY2026")
  compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
  assertFalse(model.tenantLogin.state.value.searchFailed)
  tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
  tag("login-employee-number").performTextReplacement("HR-1001")
  tag("login-password").performTextReplacement(qa.arg("password")); tag("login-password").performImeAction()
  compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot!=null || model.state.value.error!=null) }; ready()
  assertEquals("hr",model.state.value.boot!!.membership!!.role); calendar()
  val team = model.state.value.leaveCalendar!!.teams!!.single { it.id == "qa-filter-team-a" }
  assertEquals("QA Crew",team.nameTranslations["en"]); assertEquals("模拟团队",team.nameTranslations["zh"])
  tag("leave-calendar-list").performScrollToNode(hasTestTag("leave-calendar-team-qa-filter-team-a"))
  compose.onNodeWithText("QA Crew").assertIsDisplayed(); qa.screenshot("team-i18n-en")
  qa.nav("profile"); tag("language-settings").performScrollTo().performClick(); tag("language-option-zh").performScrollTo().performClick(); tag("language-apply").performClick()
  compose.waitUntil(30_000) { compose.activity.resources.configuration.locales[0].language == "zh" };ready(); qa.nav("leave");calendar()
  tag("leave-calendar-list").performScrollToNode(hasTestTag("leave-calendar-team-qa-filter-team-a"))
  compose.onNodeWithText("模拟团队").assertIsDisplayed(); tag("language-apply").assertDoesNotExist(); Thread.sleep(2000); qa.screenshot("team-i18n-zh")
  qa.nav("profile"); tag("language-settings").performScrollTo().performClick(); tag("language-option-ms").performScrollTo().performClick(); tag("language-apply").performClick()
  compose.waitUntil(30_000) { compose.activity.resources.configuration.locales[0].language == "ms" };ready(); qa.nav("leave");calendar()
  tag("leave-calendar-list").performScrollToNode(hasTestTag("leave-calendar-team-qa-filter-team-a"))
  compose.onNodeWithText(team.name).assertIsDisplayed(); tag("language-apply").assertDoesNotExist(); Thread.sleep(2000); qa.screenshot("team-i18n-ms-fallback")
 }
}
