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

/** Uses only a disposable local service and synthetic employee. */
@RunWith(AndroidJUnit4::class)
class LiveLeaveWithdrawalSessionQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private fun tag(name: String) = compose.onNodeWithTag(name)
    private fun journal() = LeaveWithdrawalJournal((compose.activity.application as WorkPassApplication).sessionStore)
    private fun login() {
        if (model.tenantLogin.state.value.selected == null) {
            tag("login-company-search").performTextReplacement(qa.arg("companyCode"))
            compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
            assertFalse(model.tenantLogin.state.value.searchFailed)
            tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
        }
        tag("login-employee-number").performTextReplacement(qa.arg("employeeNumber"))
        tag("login-password").performTextReplacement(qa.arg("password"))
        tag("login-password").performImeAction()
        compose.waitUntil(90_000) { model.state.value.boot != null || model.state.value.error != null }
    }
    @Test fun revokedSessionRequiresLoginAndPreservesWithdrawalForRecovery() {
        assumeTrue(qa.args.getString("allowWrites") == "true" && qa.args.getString("withdrawSessionQa") == "true")
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
        login()
        compose.waitUntil(90_000) { model.state.value.boot != null && !model.state.value.loading && !model.state.value.busy }
        assertNull(model.state.value.error)
        val identity = EntitlementIdentity.from(qa.api().server.toString(), model.state.value.boot!!)!!
        val id = qa.arg("requestId")
        compose.runOnIdle { model.openLeaves("mine") }
        compose.waitUntil(90_000) { !model.state.value.loading && model.state.value.leavePage.items.any { it.id == id && it.status == "pending" } }
        tag("leave-cancel-$id").performScrollTo().performClick()
        tag("leave-action-confirm").performClick()
        compose.waitUntil(90_000) { !model.state.value.busy && model.state.value.boot == null && model.state.value.error != null }
        assertEquals("session_expired", model.state.value.error)
        val pending = journal().read(identity)
        assertNotNull(pending)
        assertEquals(id, pending!!.requestId)
        compose.runOnIdle { model.dismissError() }
        login()
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && model.state.value.boot != null && model.state.value.error == "leave_withdrawal_pending" }
        assertEquals(pending.key, journal().read(identity)?.key)
        tag("leave-withdrawal-recover").performClick()
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && model.state.value.leavePage.items.any { it.id == id && it.status == "cancelled" } }
        assertNull(model.state.value.error)
        assertNull(journal().read(identity))
    }
}
