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
class LiveRosterSourceTranslationQaTest {
 @get:Rule val compose=createAndroidComposeRule<MainActivity>()
 private val qa by lazy { QaUi(compose) }
 private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
 private val c get()=model.rosterController
 private fun tag(name:String)=compose.onNodeWithTag(name)
 private fun ready() { compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && c.state.value?.loading!=true };assertNull(model.state.value.error);assertNull(c.state.value?.error) }
 private fun open(date:String) { compose.runOnIdle { c.openDay(qa.arg("personId"),date) };ready();compose.waitUntil(90_000){c.state.value?.day!=null};tag("roster-day").performScrollToNode(hasTestTag("roster-summary")) }
 private fun summary(label:String) { tag("roster-summary").assert(hasAnyDescendant(hasText(label)));tag("roster-day").performScrollToNode(hasTestTag("roster-summary")) }
 @Test fun oldAndLegacySourceRemainStableAcrossLanguages() {
  if(model.tenantLogin.state.value.selected!=null)tag("login-change-company").performScrollTo().performClick()
  tag("login-company-search").performTextReplacement("JOURNEY2026");compose.waitUntil(90_000){model.tenantLogin.state.value.searched||model.tenantLogin.state.value.searchFailed}
  assertFalse(model.tenantLogin.state.value.searchFailed);tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
  tag("login-employee-number").performTextReplacement("WK-1001");tag("login-password").performTextReplacement(qa.arg("password"));tag("login-password").performImeAction()
  compose.waitUntil(90_000){!model.state.value.loading&&!model.state.value.busy&&(model.state.value.boot!=null||model.state.value.error!=null)};ready();assertEquals("employee",model.state.value.boot!!.membership!!.role)
  open("2026-11-10");assertEquals("Frozen Crew",c.state.value!!.day!!.scheduleSource.selected!!.labelTranslations["en"]);summary("Frozen Crew");qa.screenshot("roster-frozen-en")
  tag("roster-day").performScrollToNode(hasTestTag("roster-open-selected"));tag("roster-open-selected").performClick();ready();tag("roster-source-detail").assertExists();compose.onAllNodesWithText("Frozen Crew").onFirst().assertExists();tag("roster-back").performClick();ready();tag("roster-back").performClick();ready()
  qa.nav("profile");tag("language-settings").performScrollTo().performClick();tag("language-option-zh").performScrollTo().performClick();tag("language-apply").performClick()
  compose.waitUntil(30_000){compose.activity.resources.configuration.locales[0].language=="zh"};ready();tag("language-apply").assertDoesNotExist();Thread.sleep(2000)
  open("2026-11-10");summary("冻结团队");qa.screenshot("roster-frozen-zh");tag("roster-back").performClick();ready()
  open("2026-11-11");assertTrue(c.state.value!!.day!!.scheduleSource.selected!!.labelTranslations.isEmpty());summary("Original Team");qa.screenshot("roster-legacy-zh")
 }
}
