package com.workpasshub.android
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.workpasshub.android.ui.WorkPassViewModel
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.net.HttpURLConnection
import java.net.URL
import org.json.JSONObject

/** Holds a genuine synthetic server response, then releases it after a newer response. */
@RunWith(AndroidJUnit4::class)
class LeavePreviewRaceLiveQaTest {
 @get:Rule val compose = createAndroidComposeRule<MainActivity>()
 private val qa by lazy { QaUi(compose) }
 private val args by lazy { InstrumentationRegistry.getArguments() }
 private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
 private fun arg(name: String) = requireNotNull(args.getString(name))
 private fun tag(name: String) = compose.onNodeWithTag(name)
 private fun request(path: String, post: Boolean = false): String {
  val c = URL("http://127.0.0.1:3108/__qa/$path").openConnection() as HttpURLConnection
  c.connectTimeout=5000; c.readTimeout=5000; if(post) c.requestMethod="POST"
  try { check(c.responseCode in 200..299); return c.inputStream.bufferedReader().readText() } finally { c.disconnect() }
 }
 private fun status(key: String) = JSONObject(request("status")).getBoolean(key)
 @Test fun newestWarningSurvivesLateOlderSuccessfulResponse() {
  compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
  if(model.tenantLogin.state.value.selected != null) tag("login-change-company").performScrollTo().performClick()
  tag("login-company-search").performTextReplacement(arg("companyCode"))
  compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
  assertFalse(model.tenantLogin.state.value.searchFailed)
  tag("login-company-${arg("companyId")}").performScrollTo().performClick()
  tag("login-employee-number").performTextReplacement(arg("employeeNumber"))
  tag("login-password").performTextReplacement(arg("password")); tag("login-password").performImeAction()
  compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot != null || model.state.value.error != null) }
  assertNull("Home load must complete without an inbox error", model.state.value.error)
  assertEquals(arg("companyId"),model.state.value.boot?.company?.id)
  compose.runOnIdle { model.newLeave() }
  compose.waitUntil(90_000) { model.state.value.leaveDraft != null && !model.state.value.busy }
  assertEquals(false,model.state.value.leaveConfiguration?.managed)
  compose.runOnIdle { val d=model.state.value.leaveDraft!!; model.updateLeave(d.copy(startOn="2026-12-15",endOn="2026-12-15",reason="Synthetic race")) }
  compose.waitUntil(90_000) { status("held") }
  assertFalse("Held old response must be the clear result", JSONObject(request("status")).getBoolean("heldWarning"))
  request("activate",true)
  compose.runOnIdle { model.previewLegacyEmployment() }
  compose.waitUntil(90_000) { model.state.value.leavePreview?.employmentEndConflict == true && model.state.value.leavePreviewFor == model.state.value.leaveDraft }
  tag("leave-employment-warning").performScrollTo().assertIsDisplayed(); tag("leave-submit").performScrollTo().assertIsNotEnabled()
  request("release",true); compose.waitUntil(90_000) { status("released") }; Thread.sleep(1500)
  assertTrue(model.state.value.leavePreview?.employmentEndConflict == true)
  tag("leave-employment-warning").performScrollTo().assertIsDisplayed(); tag("leave-submit").performScrollTo().assertIsNotEnabled()
  qa.screenshot("leave-preview-real-race")
 }
}
