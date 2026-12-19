package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.ui.Destination
import com.workpasshub.android.ui.WorkPassViewModel
import com.workpasshub.android.ui.payroll.PayrollTab
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Exercises a synthetic employee against the actual isolated local service. */
@RunWith(AndroidJUnit4::class)
class LivePayrollSectionBindingQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private fun tag(value: String) = compose.onNodeWithTag(value)
    private fun waitDetail() = compose.waitUntil(90_000) {
        model.payrollController.state.value?.loading != true &&
            (model.payrollController.state.value?.detail != null || model.payrollController.state.value?.error != null)
    }

    @Test fun publishedEmployeeSectionsLoadWithBoundVersions() {
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
        if (model.tenantLogin.state.value.selected != null) tag("login-change-company").performScrollTo().performClick()
        tag("login-company-search").performTextReplacement(qa.arg("companySearch"))
        compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
        assertFalse(model.tenantLogin.state.value.searchFailed)
        tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
        tag("login-employee-number").performTextReplacement(qa.arg("employeeNumber"))
        tag("login-password").performTextReplacement(qa.arg("password"))
        tag("login-password").performImeAction()
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot != null || model.state.value.error != null) }
        assertNull(model.state.value.error)
        compose.runOnIdle { model.navigate(Destination.PAYROLL) }
        compose.waitUntil(90_000) { model.payrollController.state.value?.configuration != null && model.payrollController.state.value?.loading != true }
        compose.runOnIdle { model.payrollController.openExact(qa.arg("period"), "mine", qa.arg("payrollId")) }
        waitDetail()
        var state = model.payrollController.state.value!!
        assertNull(state.error)
        assertNotNull(state.detail!!.publicationId)
        assertTrue(state.detail!!.publicationVersion!! > 0)
        for (tab in listOf(PayrollTab.LINES, PayrollTab.ROUNDING, PayrollTab.DEFERRED, PayrollTab.ALLOCATIONS)) {
            when (tab) {
                PayrollTab.LINES -> {
                    tag("payroll-detail").performScrollToNode(hasTestTag("payroll-tab-lines"))
                    tag("payroll-tab-lines").performClick()
                }
                PayrollTab.ALLOCATIONS -> {
                    tag("payroll-detail").performScrollToNode(hasTestTag("payroll-more"))
                    tag("payroll-more").performClick()
                    tag("payroll-tab-allocations").performScrollTo().performClick()
                }
                else -> compose.runOnIdle { model.payrollController.tab(tab) }
            }
            waitDetail()
            state = model.payrollController.state.value!!
            assertNull("Failed section $tab: ${state.error}", state.error)
            when (tab) {
                PayrollTab.LINES -> {
                    assertTrue(state.lines!!.items.isNotEmpty())
                    val lineTag = "payroll-line-label-${state.lines!!.items.first().id}"
                    tag("payroll-detail").performScrollToNode(hasTestTag(lineTag))
                    tag(lineTag).assertIsDisplayed()
                }
                PayrollTab.ROUNDING -> assertNotNull(state.roundingAllocations)
                PayrollTab.DEFERRED -> assertNotNull(state.deferredAllowances)
                PayrollTab.ALLOCATIONS -> {
                    assertNotNull(state.historicalAllocations)
                    tag("payroll-detail").performScrollToNode(hasText(qa.text(R.string.payroll_historical_allocations_notice)))
                    qa.node(R.string.payroll_historical_allocations_notice).assertIsDisplayed()
                }
                else -> error("Unexpected tab")
            }
        }
    }
    @Test fun nonEmptyWindowSectionsOpenFromEmployeeUi() {
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
        if (model.tenantLogin.state.value.selected != null) tag("login-change-company").performScrollTo().performClick()
        tag("login-company-search").performTextReplacement(qa.arg("companySearch"))
        compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
        assertFalse(model.tenantLogin.state.value.searchFailed)
        tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
        tag("login-employee-number").performTextReplacement(qa.arg("employeeNumber"))
        tag("login-password").performTextReplacement(qa.arg("password")); tag("login-password").performImeAction()
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot != null || model.state.value.error != null) }
        assertNull(model.state.value.error)
        compose.runOnIdle { model.navigate(Destination.PAYROLL) }
        compose.waitUntil(90_000) { model.payrollController.state.value?.configuration != null && model.payrollController.state.value?.loading != true }
        fun open(id: String) {
            compose.runOnIdle { model.payrollController.openExact(qa.arg("period"), "mine", id) }
            waitDetail(); assertNull(model.payrollController.state.value!!.error)
            assertEquals("regular_window", model.payrollController.state.value!!.detail!!.windowPeriod!!.kind)
        }
        fun select(tab: String) {
            tag("payroll-detail").performScrollToNode(hasTestTag("payroll-more")); tag("payroll-more").performClick()
            tag("payroll-tab-$tab").performScrollTo().performClick()
            waitDetail(); assertNull(model.payrollController.state.value!!.error)
        }
        open(qa.arg("mainPayroll")); select("rounding")
        val rounding = model.payrollController.state.value!!.roundingAllocations!!.items
        assertTrue(rounding.isNotEmpty()); assertTrue(rounding.all { it.rounding.disclosure == "current_only" && it.rounding.prior == null && it.rounding.cumulative == null })
        tag("payroll-detail").performScrollToNode(hasText(qa.text(R.string.inline_approved_allocation_36ea4383)))
        qa.node(R.string.inline_approved_allocation_36ea4383).assertIsDisplayed()
        open(qa.arg("firstPayroll")); select("deferred")
        val deferred = model.payrollController.state.value!!.deferredAllowances!!.items.single { it.statementId == qa.arg("statementId") }
        assertTrue(deferred.canOpenRecord)
        tag("payroll-detail").performScrollToNode(hasTestTag("payroll-deferred-open-${deferred.statementId}"))
        tag("payroll-deferred-open-${deferred.statementId}").assertIsDisplayed().performClick()
        compose.waitUntil(90_000) { model.payrollController.state.value?.loading != true && (model.payrollController.state.value?.quantity != null || model.payrollController.state.value?.error != null) }
        assertNull(model.payrollController.state.value!!.error)
        assertEquals(deferred.statementId, model.payrollController.state.value!!.quantity!!.id)
    }

}
