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
class LiveFaceSitesQaTest {
 @get:Rule val compose=createAndroidComposeRule<MainActivity>()
 private val qa by lazy { QaUi(compose) };private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
 private fun tag(s:String)=compose.onNodeWithTag(s)
 @Test fun discoverAuthorizedSitesWithoutUsingCamera() {
  compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
  if(model.tenantLogin.state.value.selected!=null) tag("login-change-company").performScrollTo().performClick()
  tag("login-company-search").performTextReplacement("JOURNEY2026");compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed };assertFalse(model.tenantLogin.state.value.searchFailed)
  tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick();tag("login-employee-number").performTextReplacement(qa.arg("employeeNumber"));tag("login-password").performTextReplacement(qa.arg("password"));tag("login-password").performImeAction()
  compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot!=null || model.state.value.error!=null) };assertNull(model.state.value.error)
  compose.runOnIdle { model.beginFace("clock_in") }
  compose.waitUntil(90_000) { model.state.value.faceSites.discovery != null || model.state.value.error != null };assertNull(model.state.value.error)
  val state=model.state.value.faceSites;val result=state.discovery!!;assertEquals(qa.arg("mode"),result.mode);assertEquals(qa.arg("count").toInt(),result.total)
  if (qa.arg("location") == "denied") { assertEquals("denied",state.location?.status);tag("face-site-continue").performScrollTo().assertIsNotEnabled() }
  if (qa.arg("location") == "disabled") { assertEquals("disabled",state.location?.status);tag("face-site-continue").performScrollTo().assertIsNotEnabled() }
  if(qa.arg("location")=="captured") {
   assertEquals("captured",state.location?.status); val ids=result.items.map { it.id }; qa.screenshot("face-sites-before-order"); assertTrue("near=${qa.arg("near")} far=${qa.arg("far")} actual=${result.items.map { it.id to it.location.distanceMeters }} fix=${state.location?.fix}",ids.indexOf(qa.arg("near")) < ids.indexOf(qa.arg("far"))); assertTrue(ids.contains(qa.arg("far")))
  }
  if(qa.arg("mode")=="selected" && qa.arg("count")=="1") { assertEquals(listOf(qa.arg("near")),result.items.map { it.id });tag("face-site-${qa.arg("far")}").assertDoesNotExist() }
  if(qa.arg("count")=="0") { assertTrue(result.reasonCodes.contains("no_authorized_sites"));tag("face-site-continue").performScrollTo().assertIsNotEnabled() }
  tag("face-site-picker").assertExists();qa.screenshot("face-sites-${qa.arg("label")}")
 }
}
