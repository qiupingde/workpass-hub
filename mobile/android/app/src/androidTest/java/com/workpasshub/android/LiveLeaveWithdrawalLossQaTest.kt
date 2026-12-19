package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.ui.WorkPassViewModel
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Uses a local proxy that drops one successful withdrawal response for a synthetic request. */
@RunWith(AndroidJUnit4::class)
class LiveLeaveWithdrawalLossQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private fun tag(name: String) = compose.onNodeWithTag(name)
    private fun ready() { compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }; assertNull(model.state.value.error) }

    @Test fun lostWithdrawalResponseRequiresRefreshOfExactRequest() {
        assumeTrue(qa.args.getString("allowWrites") == "true" && qa.args.getString("withdrawLossQa") == "true")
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
        ready(); assertEquals(qa.arg("companyId"), model.state.value.boot?.company?.id)
        val id=qa.arg("requestId")
        compose.runOnIdle { model.openLeaves("mine") }; ready()
        compose.waitUntil(90_000) { model.state.value.leavePage.items.any { it.id == id && it.status == "pending" } }
        tag("leave-cancel-$id").performScrollTo().performClick()
        tag("leave-action-confirm").performClick()
        compose.waitUntil(90_000) { model.state.value.error != null }
        if (qa.args.getString("expectJournal") == "true") {
            assertEquals("leave_withdrawal_pending", model.state.value.error)
            assertEquals(id, model.state.value.leaveRequestId)
            assertTrue(model.state.value.leaveWithdrawalPending)
            qa.node(R.string.leave_withdrawal_pending).assertIsDisplayed()
            tag("leave-withdrawal-recover").performClick()
            compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && model.state.value.leavePage.items.any { it.id == id && it.status == "cancelled" } }
            assertNull(model.state.value.error)
            assertFalse(model.state.value.leaveWithdrawalPending)
            return
        }
        assertEquals("leave_withdrawal_uncertain", model.state.value.error)
        assertEquals(id, model.state.value.leaveRequestId)
        qa.node(R.string.leave_withdrawal_uncertain).assertIsDisplayed()
        tag("leave-withdrawal-refresh").performClick()
        if (qa.args.getString("readFailsOnce") == "true") {
            compose.waitUntil(90_000) { !model.state.value.loading && model.state.value.error != null }
            assertEquals("leave_withdrawal_uncertain", model.state.value.error)
            assertEquals(id, model.state.value.leaveRequestId)
            assertTrue(model.state.value.leaveWithdrawalRecovery)
            assertTrue(model.state.value.leavePage.items.isEmpty())
            tag("leave-withdrawal-refresh").performClick()
        }
        compose.waitUntil(90_000) { !model.state.value.loading && model.state.value.leavePage.items.any { it.id == id && it.status == "cancelled" } }
        assertNull(model.state.value.error)
        assertFalse(model.state.value.leaveWithdrawalRecovery)
        assertEquals("cancelled", runBlocking { qa.api().leaves(qa.arg("companyId"), "mine", requestId = id).items.single().status })
        assertEquals(id, model.state.value.leaveRequestId)
    }
}
