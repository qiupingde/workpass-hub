package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.ui.WorkPassViewModel
import com.workpasshub.android.i18n.inlineText
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Synthetic bytes and a stub face service exercise the app/API, not biometric recognition. */
@RunWith(AndroidJUnit4::class)
class LiveFaceSubmitReviewQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private fun tag(name: String) = compose.onNodeWithTag(name)
    private fun idle() { compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && model.attendanceController.state.value?.loading != true }; assertNull(model.state.value.error); assertNull(model.attendanceController.state.value?.error) }
    @Test fun actualFaceRequestNavigatesToHeldAttendanceAndSubmitsCorrection() {
        assumeTrue(qa.args.getString("faceSubmitSynthetic") == "true")
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
        if (model.tenantLogin.state.value.selected != null) tag("login-change-company").performScrollTo().performClick()
        tag("login-company-search").performTextReplacement("JOURNEY2026")
        compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }; assertFalse(model.tenantLogin.state.value.searchFailed)
        tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
        tag("login-employee-number").performTextReplacement(qa.arg("employeeNumber")); tag("login-password").performTextReplacement(qa.arg("password")); tag("login-password").performImeAction()
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot != null || model.state.value.error != null) }; assertNull(model.state.value.error)
        compose.runOnIdle { model.beginFace("clock_in") }
        compose.waitUntil(90_000) { model.state.value.faceSites.discovery != null || model.state.value.error != null }; idle()
        val unfenced = qa.args.getString("unfencedSynthetic") == "true"
        assertEquals(!unfenced, model.state.value.attendanceConfiguration?.faceReviewRequired)
        if (!unfenced) {
            tag("face-review-policy-notice").assertExists()
            qa.screenshot("face-review-policy-notice")
        }
        val target=qa.arg("siteId")
        val discovery = model.state.value.faceSites.discovery!!
        assertTrue(discovery.items.any { it.id==target && discovery.canSelect(it) })
        if (unfenced) {
            assertTrue(discovery.unfencedFaceReview)
            assertNull(discovery.recommendedSiteId)
            compose.onNodeWithTag("face-site-$target-fence-setup-help", useUnmergedTree = true).performScrollTo().assertIsDisplayed()
        }
        tag("face-site-$target").performScrollTo().performClick()
        tag("face-site-continue").performScrollTo().performClick()
        compose.waitUntil(90_000) { model.state.value.faceSession != null || model.state.value.error != null }; idle()
        val sessionId=model.state.value.faceSession!!.sessionId
        compose.waitUntil(90_000) { model.state.value.faceScreen && model.state.value.faceSession?.sessionId == sessionId }
        val synthetic="synthetic-not-a-real-photo".repeat(12).toByteArray()
        compose.runOnIdle { model.photoCaptured(synthetic, sessionId) }
        compose.waitUntil(90_000) { model.state.value.photo != null || model.state.value.error != null }
        assertNull(model.state.value.error)
        compose.waitUntil(90_000) { compose.onAllNodesWithText(compose.activity.getString(R.string.submit_photo)).fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithText(compose.activity.getString(R.string.submit_photo)).performScrollTo().performClick()
        compose.waitUntil(90_000) { model.state.value.attendanceOpen || model.state.value.error != null }; idle()
        tag("attendance-event-detail").assertExists()
        val event=model.attendanceController.state.value!!.event!!
        assertEquals("face_verified",event.source); assertEquals("review_required",event.disposition)
        assertTrue(event.reasonCodes.contains(if (unfenced) "location_review_required" else "face_review_required")); assertNull(model.attendanceController.state.value!!.configuration!!.openClock)
        tag("attendance-event-detail").performScrollToNode(hasTestTag("attendance-event-references"))
        compose.onAllNodesWithText(event.id, substring = true).assertCountEquals(0)
        tag("attendance-event-references").performClick()
        compose.onAllNodesWithText(event.id, substring = true).assertCountEquals(1)
        tag("attendance-event-references").performClick()
        tag("attendance-event-detail").performScrollToNode(hasTestTag("attendance-correct-accept_evidence")); tag("attendance-correct-accept_evidence").performClick(); idle()
        tag("attendance-correction-editor").performScrollToNode(hasTestTag("attendance-correction-reason")); tag("attendance-correction-reason").performTextReplacement("Synthetic face attendance API review")
        tag("attendance-correction-editor").performScrollToNode(hasTestTag("attendance-submit-correction")); tag("attendance-submit-correction").performClick(); idle()
        assertEquals("pending",model.attendanceController.state.value!!.correction!!.status); assertFalse(model.attendanceController.state.value!!.correction!!.canReview)
        compose.onNodeWithText(inlineText(R.string.inline_effective_before_correction_e3d04a39) + "—").assertExists()
        val correctionId=model.attendanceController.state.value!!.correction!!.id
        tag("attendance-correction-detail").performScrollToNode(hasTestTag("attendance-correction-references"))
        compose.onAllNodesWithText(correctionId, substring = true).assertCountEquals(0)
        compose.onAllNodesWithText(event.id, substring = true).assertCountEquals(0)
        tag("attendance-correction-references").performClick()
        compose.onAllNodesWithText(correctionId, substring = true).assertCountEquals(1)
        compose.onAllNodesWithText(event.id, substring = true).assertCountEquals(1)
        tag("attendance-correction-references").performClick()
        qa.screenshot("face-submit-review-pending")
    }
    @Test fun approvedFaceRequestIsVisibleAfterIndependentReview() {
        assumeTrue(qa.args.getString("faceSubmitApproved") == "true")
        compose.waitUntil(90_000) { model.state.value.boot != null || model.state.value.error != null }; assertNull(model.state.value.error)
        compose.runOnIdle { model.openHeldFaceAttendance(qa.arg("eventId")) }; idle()
        tag("attendance-event-detail").assertExists()
        val event=model.attendanceController.state.value!!.event!!
        assertEquals("face_verified",event.source); assertEquals("accepted",event.disposition)
        assertNotNull(event.effective?.correctionId); assertFalse(event.location.identityVerified)
        assertNotNull(model.attendanceController.state.value!!.configuration!!.openClock)
        tag("attendance-event-detail").performScrollToNode(hasTestTag("attendance-capture-location-assessment"))
        val unfenced = qa.args.getString("unfencedSynthetic") == "true"
        if (unfenced) {
            tag("attendance-location-disposition").assertTextEquals(inlineText(R.string.inline_manual_review_required_920c614a))
            assertTrue(event.reasonCodes.contains("location_review_required"))
        } else {
            tag("attendance-location-disposition").assertTextEquals(compose.activity.getString(R.string.attendance_location_no_review_flag))
            tag("attendance-event-detail").performScrollToNode(hasTestTag("attendance-recorded-reasons"))
            tag("attendance-event-detail").performScrollToNode(hasText(compose.activity.getString(R.string.attendance_face_review_policy_applied)))
            compose.onNodeWithText(compose.activity.getString(R.string.attendance_face_review_policy_applied)).assertExists()
        }
        qa.screenshot("face-submit-review-approved")
    }
}
