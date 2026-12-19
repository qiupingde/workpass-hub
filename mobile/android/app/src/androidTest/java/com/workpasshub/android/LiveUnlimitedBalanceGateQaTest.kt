package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.ui.LeaveTab
import com.workpasshub.android.ui.WorkPassViewModel
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Read-only verification against an isolated synthetic tenant. */
@RunWith(AndroidJUnit4::class)
class LiveUnlimitedBalanceGateQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private fun tag(value: String) = compose.onNodeWithTag(value)
    private fun ready() { compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }; assertNull(model.state.value.error) }
    @Test fun employeeReadsUnlimitedBalanceThroughCurrentServer() {
        ready()
        if (model.tenantLogin.state.value.selected == null) {
            tag("login-company-search").performTextReplacement("JOURNEY2026")
            compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
            assertFalse(model.tenantLogin.state.value.searchFailed)
            tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
        }
        tag("login-employee-number").performTextReplacement(qa.arg("worker"))
        tag("login-password").performTextReplacement(qa.arg("password"))
        tag("login-password").performImeAction()
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot != null || model.state.value.error != null) }
        ready()
        compose.runOnIdle { model.openLeaves("mine") }
        ready()
        compose.runOnIdle { model.selectLeaveTab(LeaveTab.BALANCES) }
        ready()
        val row = model.state.value.leaveBalances!!.items.single { it.policyId == qa.arg("policyId") }
        assertEquals("unlimited", row.quotaMode)
        assertEquals(0, row.availableMinutes)
        compose.onNode(hasScrollToIndexAction()).performScrollToNode(hasTestTag("leave-balance-${row.policyId}"))
        qa.node(R.string.leave_unlimited_quota).assertIsDisplayed()
        qa.screenshot("unlimited-gate-balance")
    }
    @Test fun employeeReadsTranslatedUnlimitedPolicy() {
        ready()
        if (model.tenantLogin.state.value.selected == null) {
            tag("login-company-search").performTextReplacement("JOURNEY2026")
            compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
            assertFalse(model.tenantLogin.state.value.searchFailed)
            tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
        }
        tag("login-employee-number").performTextReplacement(qa.arg("worker"))
        tag("login-password").performTextReplacement(qa.arg("password"))
        tag("login-password").performImeAction()
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot != null || model.state.value.error != null) }
        ready()
        compose.runOnIdle { model.openLeaves("mine") }; ready()
        compose.runOnIdle { model.selectLeaveTab(LeaveTab.BALANCES) }; ready()
        val row = model.state.value.leaveBalances!!.items.single { it.policyId == qa.arg("policyId") }
        assertEquals("Unlimited unpaid leave", row.policyNameTranslations["en"])
        compose.onNode(hasScrollToIndexAction()).performScrollToNode(hasTestTag("leave-balance-${row.policyId}"))
        compose.onNodeWithText("Unlimited unpaid leave").assertIsDisplayed()
        qa.node(R.string.leave_unlimited_quota).assertIsDisplayed()
        qa.screenshot("unlimited-translated-balance")
    }
}
