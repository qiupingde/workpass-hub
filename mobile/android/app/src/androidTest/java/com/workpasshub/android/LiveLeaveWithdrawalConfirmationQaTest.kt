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

/** Writes only to a separately prepared synthetic company and request. */
@RunWith(AndroidJUnit4::class)
class LiveLeaveWithdrawalConfirmationQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private fun tag(name: String) = compose.onNodeWithTag(name)
    private fun ready() {
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
        assertNull(model.state.value.error)
    }
    @Test fun employeeCanKeepThenWithdrawWithBalanceRestored() {
        assumeTrue(qa.args.getString("allowWrites") == "true" && qa.args.getString("withdrawQa") == "true")
        ready()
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
        ready()
        assertEquals(qa.arg("companyId"), model.state.value.boot?.company?.id)
        val id = qa.arg("requestId")
        fun request() = runBlocking { qa.api().leaves(qa.arg("companyId"), "mine").items.single { it.id == id } }
        fun balance() = runBlocking { qa.api().leaveBalances(qa.arg("companyId"), 2030).items.single { it.policyId == qa.arg("policyId") } }
        val before = balance()
        assertEquals("pending", request().status)
        assertEquals(480, before.reservedMinutes)
        compose.runOnIdle { model.openLeaves("mine") }; ready()
        compose.waitUntil(90_000) { model.state.value.leavePage.items.any { it.id == id } }
        tag("leave-cancel-$id").performScrollTo().performClick()
        qa.node(R.string.leave_withdraw_impact).assertIsDisplayed()
        tag("leave-action-dismiss").performClick(); ready()
        assertEquals("pending", request().status)
        assertEquals(before.reservedMinutes, balance().reservedMinutes)
        tag("leave-cancel-$id").performScrollTo().performClick()
        tag("leave-action-confirm").performClick(); ready()
        compose.waitUntil(90_000) { runBlocking { qa.api().leaves(qa.arg("companyId"), "mine").items.single { it.id == id }.status == "cancelled" } }
        val after = balance()
        assertEquals(before.reservedMinutes - 480, after.reservedMinutes)
        assertEquals(before.availableMinutes + 480, after.availableMinutes)
        assertEquals(before.usedMinutes, after.usedMinutes)
    }
}
