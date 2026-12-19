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

/** Isolated synthetic tenant and a local proxy that drops one committed response. */
@RunWith(AndroidJUnit4::class)
class LiveLeaveRecoveryDraftQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private fun tag(value: String) = compose.onNodeWithTag(value)
    private fun idle() = compose.waitUntil(90000) { !model.state.value.loading && !model.state.value.busy }
    private fun draft(day: String, reason: String) {
        compose.runOnIdle { model.newLeave() }
        compose.waitUntil(90000) { !model.state.value.busy && (model.state.value.leaveDraft != null || model.state.value.error != null) }
        assertNull(model.state.value.error)
        compose.runOnIdle { val d = model.state.value.leaveDraft!!; model.updateLeave(d.copy(startOn = day, endOn = day, reason = reason)) }
        tag("leave-preview").performScrollTo().performClick()
        compose.waitUntil(90000) { !model.state.value.busy && (model.state.value.leavePreview != null || model.state.value.error != null) }
        assertNull(model.state.value.error); assertTrue(model.state.value.leavePreview!!.canSubmit)
    }
    @Test fun lostResponseRetainsOriginalAndBlocksSecondDraftUntilRecovery() {
        assumeTrue("Synthetic live test requires the isolated recoveryqa application", BuildConfig.APPLICATION_ID.endsWith(".recoveryqa"))
        idle()
        if (model.tenantLogin.state.value.selected != null) tag("login-change-company").performScrollTo().performClick()
        tag("login-company-search").performTextReplacement("JOURNEY2026")
        compose.waitUntil(90000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
        assertFalse(model.tenantLogin.state.value.searchFailed)
        tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
        tag("login-employee-number").performTextReplacement(qa.arg("workerNumber"))
        tag("login-password").performTextReplacement(qa.arg("password")); tag("login-password").performImeAction()
        compose.waitUntil(90000) { !model.state.value.busy && !model.state.value.loading && (model.state.value.boot != null || model.state.value.error != null) }
        assertNull(model.state.value.error)
        draft("2027-01-05", "Synthetic recovery first")
        val firstKey = model.state.value.leaveDraft!!.idempotencyKey
        tag("leave-submit").performScrollTo().performClick()
        compose.waitUntil(90000) { model.entitlementController.state.value?.let { !it.loading && it.pending != null && it.error != null } == true }
        assertEquals(firstKey, model.entitlementController.state.value!!.pending!!.requestKey)
        // Returning to leave keeps the encrypted original even if the controller is cleared.
        compose.runOnIdle { model.entitlementController.clear(); model.openLeaves("mine") }; idle()
        draft("2027-01-06", "Synthetic recovery second")
        val secondKey = model.state.value.leaveDraft!!.idempotencyKey
        tag("leave-submit").performScrollTo().performClick()
        compose.waitUntil(90000) { !model.state.value.busy && model.state.value.error != null }
        assertEquals("entitlement_unknown_outcome", model.state.value.error)
        assertEquals(secondKey, model.state.value.leaveDraft?.idempotencyKey)
        assertEquals("Synthetic recovery second", model.state.value.leaveDraft?.reason)
        tag("leave-recover-previous").performClick()
        compose.waitUntil(90000) { model.entitlementController.state.value?.let { !it.loading && it.pending != null } == true }
        assertEquals(firstKey, model.entitlementController.state.value!!.pending!!.requestKey)
        tag("entitlement-recover").performScrollTo().performClick()
        compose.waitUntil(90000) { model.entitlementController.state.value?.let { !it.loading && it.pending == null && it.leave != null } == true }
        assertEquals("pending", model.entitlementController.state.value!!.leave!!.status)
        assertEquals("2027-01-05", model.entitlementController.state.value!!.leave!!.startOn)
        val firstId = model.entitlementController.state.value!!.leave!!.id
        assertEquals(secondKey, model.state.value.leaveDraft?.idempotencyKey)
        assertNull(model.state.value.leavePreview)
        tag("entitlement-back").performClick()
        compose.waitUntil(90000) { model.entitlementController.state.value == null && !model.state.value.loading }
        assertEquals("Synthetic recovery second", model.state.value.leaveDraft?.reason)
        tag("leave-submit").performScrollTo().assertIsNotEnabled()
        tag("leave-preview").performScrollTo().performClick()
        compose.waitUntil(90000) { !model.state.value.busy && (model.state.value.leavePreview != null || model.state.value.error != null) }
        assertNull(model.state.value.error); assertTrue(model.state.value.leavePreview!!.canSubmit)
        tag("leave-submit").performScrollTo().assertIsEnabled().performClick()
        compose.waitUntil(90000) { model.entitlementController.state.value?.let { !it.loading && it.pending == null && it.leave?.startOn == "2027-01-06" } == true }
        assertEquals("pending", model.entitlementController.state.value!!.leave!!.status)
        val secondId = model.entitlementController.state.value!!.leave!!.id
        assertNotEquals(firstId, secondId)
        assertNotEquals(qa.arg("workerNumber"), qa.arg("hrNumber"))
        compose.runOnIdle { model.signOut() }
        compose.waitUntil(90000) { compose.onAllNodesWithTag("login-employee-number").fetchSemanticsNodes().isNotEmpty() }
        tag("login-employee-number").performTextReplacement(qa.arg("hrNumber"))
        tag("login-password").performTextReplacement(qa.arg("password")); tag("login-password").performImeAction()
        compose.waitUntil(90000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot != null || model.state.value.error != null) }
        assertNull(model.state.value.error)
        compose.runOnIdle { model.openLeaves("review") }
        compose.waitUntil(90000) { !model.state.value.busy && model.state.value.leavePage.items.map { it.id }.containsAll(listOf(firstId, secondId)) }
        for (id in listOf(firstId, secondId)) {
            assertTrue(model.state.value.leavePage.items.single { it.id == id }.canReview)
            tag("leave-request-list").performScrollToNode(hasTestTag("leave-approve-$id"))
            tag("leave-approve-$id").performScrollTo().performClick()
            compose.waitUntil(10000) { compose.onAllNodesWithText(qa.text(R.string.leave_review_reason), substring = true).fetchSemanticsNodes().isNotEmpty() }
            qa.node(R.string.leave_review_reason).performTextReplacement("Synthetic independent HR approval")
            qa.node(R.string.confirm).performClick()
            compose.waitUntil(90000) { !model.state.value.busy && model.state.value.leavePage.items.any { it.id == id && it.status == "approved" } }
            assertNull(model.state.value.error)
            // The success snackbar overlays the lower viewport until it finishes.
            compose.waitUntil(15000) { model.state.value.message == null }
        }
    }
    @Test fun standaloneSecondApproval() {
        assumeTrue("Synthetic live followup only", BuildConfig.APPLICATION_ID.endsWith(".recoveryqa") && qa.args.getString("phase") == "followup")
        idle()
        if (model.tenantLogin.state.value.selected != null) tag("login-change-company").performScrollTo().performClick()
        tag("login-company-search").performTextReplacement("JOURNEY2026")
        compose.waitUntil(90000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
        assertFalse(model.tenantLogin.state.value.searchFailed)
        tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
        tag("login-employee-number").performTextReplacement(qa.arg("hrNumber"))
        tag("login-password").performTextReplacement(qa.arg("password")); tag("login-password").performImeAction()
        compose.waitUntil(90000) { !model.state.value.busy && !model.state.value.loading && (model.state.value.boot != null || model.state.value.error != null) }
        assertNull(model.state.value.error)
        compose.runOnIdle { model.openLeaves("review") }
        val id = qa.arg("secondId")
        compose.waitUntil(90000) { !model.state.value.busy && model.state.value.leavePage.items.any { it.id == id } }
        assertTrue(model.state.value.leavePage.items.single { it.id == id }.canReview)
        tag("leave-request-list").performScrollToNode(hasTestTag("leave-approve-$id"))
        tag("leave-approve-$id").performScrollTo().performClick()
        compose.waitUntil(10000) { compose.onAllNodesWithText(qa.text(R.string.leave_review_reason), substring = true).fetchSemanticsNodes().isNotEmpty() }
        qa.node(R.string.leave_review_reason).performTextReplacement("Synthetic independent HR approval")
        qa.node(R.string.confirm).performClick()
        compose.waitUntil(90000) { !model.state.value.busy && model.state.value.leavePage.items.any { it.id == id && it.status == "approved" } }
        assertNull(model.state.value.error)
    }
}
