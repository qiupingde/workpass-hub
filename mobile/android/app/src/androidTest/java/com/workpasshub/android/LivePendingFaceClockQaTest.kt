package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.ui.WorkPassViewModel
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import kotlinx.serialization.json.jsonPrimitive

/** Actual Android/API path with synthetic bytes, mock recognition and emulator GPS. */
@RunWith(AndroidJUnit4::class)
class LivePendingFaceClockQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private fun tag(name:String)=compose.onNodeWithTag(name)
    private fun idle() { compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && model.attendanceController.state.value?.loading != true }; assertNull(model.state.value.error); assertNull(model.attendanceController.state.value?.error) }
    private fun sendSynthetic(label:String) {
        compose.waitUntil(90_000) { model.state.value.faceSession != null || model.state.value.error != null }; idle()
        val id=model.state.value.faceSession!!.sessionId
        val image=("synthetic-not-a-real-photo".repeat(12)+label).toByteArray()
        compose.runOnIdle { model.photoCaptured(image,id) }
        compose.onNodeWithText(compose.activity.getString(R.string.submit_photo)).performScrollTo().performClick()
        compose.waitUntil(90_000) { model.state.value.attendanceOpen || model.state.value.error != null }; idle()
        tag("attendance-event-detail").assertExists()
    }
    @Test fun approvedUnfencedStartStillRequiresClockOutReview() {
        assumeTrue(qa.args.getString("unfencedClockOutSynthetic") == "true")
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
        if (model.tenantLogin.state.value.selected != null) tag("login-change-company").performScrollTo().performClick()
        tag("login-company-search").performTextReplacement("JOURNEY2026")
        compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
        assertFalse(model.tenantLogin.state.value.searchFailed)
        tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
        tag("login-employee-number").performTextReplacement(qa.arg("employeeNumber"))
        tag("login-password").performTextReplacement(qa.arg("password")); tag("login-password").performImeAction()
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot != null || model.state.value.error != null) }; assertNull(model.state.value.error)
        compose.runOnIdle { model.beginFace("clock_in") }
        compose.waitUntil(90_000) { model.state.value.faceSites.discovery != null || model.state.value.error != null }; idle()
        tag("face-site-${qa.arg("siteId")}").performScrollTo().performClick(); tag("face-site-continue").performScrollTo().performClick(); sendSynthetic("-approved-unfenced-in")
        val first = model.attendanceController.state.value!!.event!!
        assertEquals("review_required", first.disposition)
        assertTrue(first.reasonCodes.contains("location_review_required"))
        assertEquals("approved", java.net.URL(qa.arg("reviewControl") + "?inId=" + first.id).readText())
        compose.runOnIdle { model.closeAttendance() }
        compose.waitUntil(90_000) { !model.state.value.attendanceOpen && !model.state.value.loading && model.state.value.attendanceConfiguration?.openClock != null }; idle()
        tag("home-list").performScrollToNode(hasTestTag("face-open-clock-out")); tag("face-open-clock-out").performClick()
        compose.waitUntil(90_000) { model.state.value.faceSites.fixedClockOutSite != null || model.state.value.error != null }; idle()
        tag("face-site-continue").performScrollTo().performClick(); sendSynthetic("-approved-unfenced-out")
        val end = model.attendanceController.state.value!!.event!!
        assertEquals("review_required", end.disposition)
        assertTrue(end.reasonCodes.contains("location_review_required"))
        assertNotNull(model.attendanceController.state.value!!.configuration!!.openClock)
        tag("attendance-event-detail").performScrollToNode(hasTestTag("attendance-correct-accept_evidence")); tag("attendance-correct-accept_evidence").performClick(); idle()
        val ops = model.attendanceController.state.value!!.draft!!.operations
        assertEquals(1, ops.size); assertEquals(end.id, ops.single()["eventId"]!!.jsonPrimitive.content)
        tag("attendance-correction-editor").performScrollToNode(hasTestTag("attendance-correction-reason")); tag("attendance-correction-reason").performTextReplacement("Synthetic sequential clock-out review")
        androidx.test.platform.app.InstrumentationRegistry.getInstrumentation().uiAutomation.performGlobalAction(android.accessibilityservice.AccessibilityService.GLOBAL_ACTION_BACK)
        compose.waitForIdle()
        tag("attendance-correction-editor").performScrollToNode(hasTestTag("attendance-submit-correction")); tag("attendance-submit-correction").performClick(); idle()
        assertEquals("pending", model.attendanceController.state.value!!.correction!!.status)
        assertFalse(model.attendanceController.state.value!!.correction!!.canReview)
        qa.screenshot("unfenced-approved-start-clockout-held")
    }
    @Test fun employeeCanCaptureBothPendingPunchesAndSubmitOneReview() {
        assumeTrue(qa.args.getString("pendingFaceSynthetic")=="true")
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
        if(model.tenantLogin.state.value.selected!=null)tag("login-change-company").performScrollTo().performClick()
        tag("login-company-search").performTextReplacement("JOURNEY2026");compose.waitUntil(90_000){model.tenantLogin.state.value.searched||model.tenantLogin.state.value.searchFailed};assertFalse(model.tenantLogin.state.value.searchFailed)
        tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick();tag("login-employee-number").performTextReplacement(qa.arg("employeeNumber"));tag("login-password").performTextReplacement(qa.arg("password"));tag("login-password").performImeAction()
        compose.waitUntil(90_000){!model.state.value.loading&&!model.state.value.busy&&(model.state.value.boot!=null||model.state.value.error!=null)};assertNull(model.state.value.error)
        compose.runOnIdle {model.beginFace("clock_in")};compose.waitUntil(90_000){model.state.value.faceSites.discovery!=null||model.state.value.error!=null};idle()
        tag("face-site-${qa.arg("siteId")}").performScrollTo().performClick();tag("face-site-continue").performScrollTo().performClick();sendSynthetic("-in")
        val first=model.attendanceController.state.value!!.event!!;assertEquals("review_required",first.disposition);assertNull(model.attendanceController.state.value!!.configuration!!.openClock)
        compose.runOnIdle {model.closeAttendance()};compose.waitUntil(90_000){!model.state.value.attendanceOpen&&!model.state.value.loading&&model.state.value.attendanceConfiguration?.pendingFaceClock!=null};idle()
        assertEquals(first.id,model.state.value.attendanceConfiguration!!.pendingFaceClock!!.eventId)
        tag("home-list").performScrollToNode(hasTestTag("face-pending-clock-out"));tag("face-pending-clock-out").performClick()
        compose.waitUntil(90_000){model.state.value.faceSites.fixedClockOutSite!=null||model.state.value.error!=null};idle()
        tag("face-site-continue").performScrollTo().performClick();sendSynthetic("-out")
        val second=model.attendanceController.state.value!!.event!!;assertEquals("review_required",second.disposition);assertEquals(first.id,second.pendingClockInEventId);assertNull(model.attendanceController.state.value!!.configuration!!.openClock)
        tag("attendance-event-detail").performScrollToNode(hasTestTag("attendance-correct-accept_evidence"));tag("attendance-correct-accept_evidence").performClick();idle()
        val ops=model.attendanceController.state.value!!.draft!!.operations;assertEquals(2,ops.size);assertEquals(listOf(first.id,second.id),ops.map{it["eventId"]!!.jsonPrimitive.content})
        tag("attendance-correction-editor").performScrollToNode(hasTestTag("attendance-correction-reason"));tag("attendance-correction-reason").performTextReplacement("Synthetic pending start and end review")
        tag("attendance-correction-editor").performScrollToNode(hasTestTag("attendance-submit-correction"));tag("attendance-submit-correction").performClick();idle()
        assertEquals("pending",model.attendanceController.state.value!!.correction!!.status);assertFalse(model.attendanceController.state.value!!.correction!!.canReview);qa.screenshot("pending-face-both-punches")
    }
    @Test fun approvedPairAppearsAsClosedOnEmployeeDevice() {
        assumeTrue(qa.args.getString("pendingFaceApproved")=="true")
        compose.waitUntil(90_000){model.state.value.boot!=null||model.state.value.error!=null};assertNull(model.state.value.error)
        compose.runOnIdle {model.openAttendance()};idle()
        val config=model.attendanceController.state.value!!.configuration!!
        assertNull(config.openClock);assertNull(config.pendingFaceClock)
        tag("attendance-tab-events").performClick();idle()
        val events=model.attendanceController.state.value!!.events.items
        val first=events.single{it.id==qa.arg("inId")};val second=events.single{it.id==qa.arg("outId")}
        assertEquals("accepted",first.disposition);assertEquals("accepted",second.disposition);assertEquals(first.sessionKey,second.sessionKey)
        qa.screenshot("pending-face-approved-pair")
    }
    @Test fun staleClockOutDetailRefreshesAfterIndependentStartApproval() {
        assumeTrue(qa.args.getString("pendingFaceSequential") == "true")
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
        if (model.tenantLogin.state.value.selected != null) tag("login-change-company").performScrollTo().performClick()
        tag("login-company-search").performTextReplacement("JOURNEY2026")
        compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
        assertFalse(model.tenantLogin.state.value.searchFailed)
        tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
        tag("login-employee-number").performTextReplacement(qa.arg("employeeNumber"))
        tag("login-password").performTextReplacement(qa.arg("password")); tag("login-password").performImeAction()
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot != null || model.state.value.error != null) }; assertNull(model.state.value.error)
        compose.runOnIdle { model.beginFace("clock_in") }
        compose.waitUntil(90_000) { model.state.value.faceSites.discovery != null || model.state.value.error != null }; idle()
        tag("face-site-${qa.arg("siteId")}").performScrollTo().performClick(); tag("face-site-continue").performScrollTo().performClick(); sendSynthetic("-sequential-in")
        val first = model.attendanceController.state.value!!.event!!
        compose.runOnIdle { model.closeAttendance() }
        compose.waitUntil(90_000) { !model.state.value.attendanceOpen && !model.state.value.loading && model.state.value.attendanceConfiguration?.pendingFaceClock != null }; idle()
        tag("home-list").performScrollToNode(hasTestTag("face-pending-clock-out")); tag("face-pending-clock-out").performClick()
        compose.waitUntil(90_000) { model.state.value.faceSites.fixedClockOutSite != null || model.state.value.error != null }; idle()
        tag("face-site-continue").performScrollTo().performClick(); sendSynthetic("-sequential-out")
        val old = model.attendanceController.state.value!!.event!!
        assertEquals(first.id, old.pendingClockInEventId)
        val response = java.net.URL(qa.arg("reviewControl") + "?inId=" + first.id).readText()
        assertEquals("approved", response)
        // The visible event intentionally remains stale while the independent reviewer acts.
        assertEquals(old.outcomeVersion, model.attendanceController.state.value!!.event!!.outcomeVersion)
        tag("attendance-event-detail").performScrollToNode(hasTestTag("attendance-correct-accept_evidence")); tag("attendance-correct-accept_evidence").performClick(); idle()
        val draft = model.attendanceController.state.value!!.draft!!
        assertEquals(1, draft.operations.size)
        assertEquals(old.id, draft.operations.single()["eventId"]!!.jsonPrimitive.content)
        assertTrue(draft.operations.single()["outcomeVersion"]!!.jsonPrimitive.content.toInt() > old.outcomeVersion)
        tag("attendance-correction-editor").performScrollToNode(hasTestTag("attendance-correction-reason")); tag("attendance-correction-reason").performTextReplacement("Synthetic sequential clock-out review")
        tag("attendance-correction-editor").performScrollToNode(hasTestTag("attendance-submit-correction")); tag("attendance-submit-correction").performClick(); idle()
        assertEquals("pending", model.attendanceController.state.value!!.correction!!.status)
    }
    @Test fun ambiguousPendingStartsAreNotAutomaticallyMatched() {
        assumeTrue(qa.args.getString("pendingFaceAmbiguous")=="true")
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
        if(model.tenantLogin.state.value.selected!=null)tag("login-change-company").performScrollTo().performClick()
        tag("login-company-search").performTextReplacement("JOURNEY2026");compose.waitUntil(90_000){model.tenantLogin.state.value.searched||model.tenantLogin.state.value.searchFailed};assertFalse(model.tenantLogin.state.value.searchFailed)
        tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick();tag("login-employee-number").performTextReplacement(qa.arg("employeeNumber"));tag("login-password").performTextReplacement(qa.arg("password"));tag("login-password").performImeAction()
        compose.waitUntil(90_000){!model.state.value.loading&&!model.state.value.busy&&(model.state.value.boot!=null||model.state.value.error!=null)};idle()
        assertEquals(true,model.state.value.attendanceConfiguration!!.pendingFaceClockAmbiguous)
        assertNull(model.state.value.attendanceConfiguration!!.pendingFaceClock)
        tag("home-list").performScrollToNode(hasTestTag("face-pending-ambiguous"))
        tag("face-pending-clock-out").assertDoesNotExist();tag("face-nearby-clock-in").assertDoesNotExist()
        qa.screenshot("pending-face-ambiguous")
    }
}
