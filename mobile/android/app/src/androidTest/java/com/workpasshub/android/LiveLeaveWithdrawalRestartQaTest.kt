package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.data.LeaveWithdrawalJournal
import com.workpasshub.android.data.entitlement.EntitlementIdentity
import com.workpasshub.android.ui.WorkPassViewModel
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Run the stages separately with a force-stop between them against a disposable fixture. */
@RunWith(AndroidJUnit4::class)
class LiveLeaveWithdrawalRestartQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private fun tag(name: String) = compose.onNodeWithTag(name)
    private fun ready() { compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }; assertNull(model.state.value.error) }
    private fun journal() = LeaveWithdrawalJournal((compose.activity.application as WorkPassApplication).sessionStore)
    private fun identity() = EntitlementIdentity.from(qa.api().server.toString(), model.state.value.boot!!)!!

    @Test fun stageOneLostResponse() {
        assumeTrue(qa.args.getString("allowWrites") == "true" && qa.args.getString("withdrawRestartQa") == "true")
        ready()
        if (model.tenantLogin.state.value.selected == null) {
            tag("login-company-search").performTextReplacement(qa.arg("companyCode"))
            compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
            assertFalse(model.tenantLogin.state.value.searchFailed)
            tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
        }
        tag("login-employee-number").performTextReplacement(qa.arg("employeeNumber"))
        tag("login-password").performTextReplacement(qa.arg("password")); tag("login-password").performImeAction()
        compose.waitUntil(90_000) { model.state.value.boot != null || model.state.value.error != null }
        ready()
        val id = qa.arg("requestId")
        compose.runOnIdle { model.openLeaves("mine") }; ready()
        compose.waitUntil(90_000) { model.state.value.leavePage.items.any { it.id == id && it.status == "pending" } }
        tag("leave-cancel-$id").performScrollTo().performClick(); tag("leave-action-confirm").performClick()
        compose.waitUntil(90_000) { model.state.value.error != null }
        assertEquals("leave_withdrawal_pending", model.state.value.error)
        assertEquals(id, journal().read(identity())?.requestId)
        if (qa.args.getString("failListOnce") == "true" || qa.args.getString("denyListOnce") == "true") {
            compose.runOnIdle { model.dismissError(); model.showAllLeaveRequests() }
            compose.waitUntil(90_000) { !model.state.value.loading && model.state.value.error != null }
            val denied = qa.args.getString("denyListOnce") == "true"
            assertEquals("Only authorization denial should hide the durable recovery entry", !denied, model.state.value.leaveWithdrawalPending)
            compose.runOnIdle { model.dismissError() }
            if (denied) tag("leave-withdrawal-recover-inline").assertDoesNotExist()
            else tag("leave-withdrawal-recover-inline").assertIsDisplayed()
        }
    }

    @Test fun stageTwoRecoverAfterForceStop() {
        assumeTrue(qa.args.getString("allowWrites") == "true" && qa.args.getString("withdrawRestartQa") == "true")
        compose.waitUntil(90_000) { model.state.value.error != null || (!model.state.value.loading && model.state.value.boot != null) }
        assertEquals("leave_withdrawal_pending", model.state.value.error)
        val id = qa.arg("requestId")
        assertEquals(id, model.state.value.leaveRequestId)
        assertEquals(id, journal().read(identity())?.requestId)
        tag("leave-withdrawal-recover").performClick()
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && model.state.value.leavePage.items.any { it.id == id && it.status == "cancelled" } }
        assertNull(model.state.value.error)
        assertNull(journal().read(identity()))
        assertFalse(model.state.value.leaveWithdrawalPending)
    }
}
