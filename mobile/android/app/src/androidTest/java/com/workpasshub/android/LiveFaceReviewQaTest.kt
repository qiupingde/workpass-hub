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

/** Isolated synthetic server event; no camera or biometric inference is exercised. */
@RunWith(AndroidJUnit4::class)
class LiveFaceReviewQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private val controller get() = model.attendanceController
    private fun tag(name: String) = compose.onNodeWithTag(name)
    private fun idle() {
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && controller.state.value?.loading != true }
        assertNull(model.state.value.error); assertNull(controller.state.value?.error)
    }
    @Test fun heldFaceEventOpensAndEmployeeRequestsIndependentReview() {
        assumeTrue(qa.args.getString("faceReviewStage") == "pending")
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
        if (model.tenantLogin.state.value.selected != null) tag("login-change-company").performScrollTo().performClick()
        tag("login-company-search").performTextReplacement("JOURNEY2026")
        compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
        assertFalse(model.tenantLogin.state.value.searchFailed)
        tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
        tag("login-employee-number").performTextReplacement(qa.arg("employeeNumber"))
        tag("login-password").performTextReplacement(qa.arg("password"))
        tag("login-password").performImeAction()
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot != null || model.state.value.error != null) }
        assertNull(model.state.value.error)
        compose.runOnIdle { model.openHeldFaceAttendance(qa.arg("eventId")) }
        idle()
        tag("attendance-event-detail").assertExists()
        assertEquals(qa.arg("eventId"), controller.state.value!!.event!!.id)
        assertEquals("review_required", controller.state.value!!.event!!.disposition)
        assertTrue(controller.state.value!!.event!!.reasonCodes.contains("face_review_required"))
        tag("attendance-event-detail").performScrollToNode(hasTestTag("attendance-correct-accept_evidence"))
        tag("attendance-correct-accept_evidence").performClick(); idle()
        assertEquals("accept_evidence", controller.state.value!!.draft!!.operations.single()["kind"]!!.toString().trim('"'))
        tag("attendance-correction-editor").performScrollToNode(hasTestTag("attendance-correction-reason"))
        tag("attendance-correction-reason").performTextReplacement("Synthetic face attendance review request")
        tag("attendance-correction-editor").performScrollToNode(hasTestTag("attendance-submit-correction"))
        tag("attendance-submit-correction").performClick(); idle()
        assertEquals("pending", controller.state.value!!.correction!!.status)
        assertFalse(controller.state.value!!.correction!!.canReview)
        tag("attendance-approve").assertDoesNotExist()
        qa.screenshot("face-review-pending")
    }
    @Test fun independentlyApprovedEventIsVisibleOnEmployeeDevice() {
        assumeTrue(qa.args.getString("faceReviewStage") == "approved")
        compose.waitUntil(90_000) { model.state.value.boot != null || model.state.value.error != null }
        assertNull(model.state.value.error)
        compose.runOnIdle { model.openHeldFaceAttendance(qa.arg("eventId")) }
        idle()
        tag("attendance-event-detail").assertExists()
        val event = controller.state.value!!.event!!
        assertEquals(qa.arg("eventId"), event.id)
        assertEquals("accepted", event.disposition)
        assertNotNull(event.effective?.correctionId)
        assertTrue(event.location.flags.contains("location_denied"))
        assertFalse(event.location.identityVerified)
        assertNotNull(controller.state.value!!.configuration!!.openClock)
        qa.screenshot("face-review-approved")
    }
}
