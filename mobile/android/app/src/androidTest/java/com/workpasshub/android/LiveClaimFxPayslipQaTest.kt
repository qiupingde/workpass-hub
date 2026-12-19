package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.data.ApiException
import com.workpasshub.android.data.WorkPassApi
import com.workpasshub.android.data.payroll.*
import com.workpasshub.android.i18n.AppLanguage
import com.workpasshub.android.ui.Destination
import com.workpasshub.android.ui.WorkPassViewModel
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Synthetic employee and locally published payroll; no real payment. */
@RunWith(AndroidJUnit4::class)
class LiveClaimFxPayslipQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val languages get() = (compose.activity.application as WorkPassApplication).languages
    private var previous: AppLanguage? = null
    @After fun restoreLanguage() { previous?.let { lang -> compose.activityRule.scenario.onActivity { languages.select(lang, it) } } }
    private val model get() = compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] }
    private fun tag(name: String) = compose.onNodeWithTag(name)
    private fun api() = WorkPassApi((compose.activity.application as WorkPassApplication).sessionStore, BuildConfig.DEFAULT_SERVER_URL, true)

    @Test fun employeeOpensPublishedPayrollAndSeesSingleConvertedExpense() {
        previous = languages.currentState().selected
        compose.activityRule.scenario.onActivity { languages.select(AppLanguage.CHINESE, it) }
        compose.waitUntil(20_000) { languages.currentState().effective == AppLanguage.CHINESE }
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
        if (model.tenantLogin.state.value.selected != null) tag("login-change-company").performScrollTo().performClick()
        tag("login-company-search").performTextReplacement("JOURNEY2026")
        compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
        assertFalse(model.tenantLogin.state.value.searchFailed)
        tag("login-company-${qa.arg("companyA")}").performScrollTo().performClick()
        tag("login-employee-number").performTextReplacement(qa.arg("workerNumber"))
        tag("login-password").performTextReplacement(qa.arg("password"))
        tag("login-password").performImeAction()
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot != null || model.state.value.error != null) }
        assertNull(model.state.value.error)
        val active = model
        compose.runOnIdle { active.navigate(Destination.PAYROLL) }
        val controller = active.payrollController
        compose.waitUntil(90_000) { controller.state.value?.configuration != null && controller.state.value?.loading == false }
        assertEquals(qa.arg("period"), controller.state.value!!.month)
        compose.waitUntil(90_000) { controller.state.value?.records?.items?.any { it.id == qa.arg("payrollId") } == true }
        tag("payroll-list").performScrollToNode(hasTestTag("payroll-open-${qa.arg("payrollId")}"))
        tag("payroll-open-${qa.arg("payrollId")}").performClick()
        compose.waitUntil(90_000) { controller.state.value?.detail?.id == qa.arg("payrollId") && controller.state.value?.loading == false }
        val detail = controller.state.value!!.detail!!
        assertEquals("employee", detail.projection)
        assertEquals("published", detail.publicationStatus)
        assertNull(detail.managementNote)
        tag("payroll-detail").performScrollToNode(hasTestTag("payroll-tab-lines"))
        tag("payroll-tab-lines").performScrollTo().performClick()
        compose.waitUntil(90_000) { controller.state.value?.lines != null && controller.state.value?.loading == false }
        val lines = controller.state.value!!.lines!!.items
        val expense = lines.filter { it.category == "reimbursement" && it.amountCents == 1350L }
        assertEquals(1, expense.size)
        assertEquals("expense_claim", expense.single().systemLabel)
        assertTrue(lines.all { it.managementReason == null })
        tag("payroll-detail").performScrollToNode(hasTestTag("payroll-line-label-${expense.single().id}"))
        tag("payroll-line-label-${expense.single().id}").assertTextEquals("已批准的报销").assertIsDisplayed()
        compose.onNodeWithText("SGD 13.50").assertIsDisplayed()
        qa.screenshot("fx-payroll-employee")
        tag("payroll-disclosure-line-${expense.single().id}").performScrollTo().performClick()
        compose.onNodeWithText("报销").performScrollTo().assertIsDisplayed()
        compose.onAllNodesWithText("Approved reimbursement").assertCountEquals(0)
        tag("payroll-line-sources-${expense.single().id}").performScrollTo().performClick()
        compose.waitUntil(90_000) { controller.state.value?.sources != null && controller.state.value?.loading == false }
        assertTrue(controller.state.value!!.sources!!.items.any { it.reference.kind == "expense_claim" })
        tag("payroll-detail").performScrollToNode(hasText("已批准的报销"))
        assertTrue(compose.onAllNodesWithText("已批准的报销").fetchSemanticsNodes().size >= 2)
        compose.onAllNodesWithText("Approved reimbursement").assertCountEquals(0)
        val foreign = runCatching { runBlocking { api().payrollDetail(qa.arg("companyB"), "mine", qa.arg("payrollId")) } }.exceptionOrNull()
        assertTrue(foreign is ApiException && foreign.status in listOf(403, 404))
    }
}
