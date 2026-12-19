package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.i18n.AppLanguage
import com.workpasshub.android.ui.Destination
import com.workpasshub.android.ui.WorkPassViewModel
import com.workpasshub.android.ui.payroll.PayrollTab
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Real HTTP and synthetic account only; never run against production. */
@RunWith(AndroidJUnit4::class)
class LivePayrollAllowanceTranslationQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model get() = compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] }
    private fun tag(value: String) = compose.onNodeWithTag(value)

    @Test fun publishedAllowanceNameFollowsLanguageAndFallsBack() {
        assumeTrue(qa.args.getString("allowanceLabelLive") == "true")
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
        val activeModel = model
        compose.runOnIdle { activeModel.navigate(Destination.PAYROLL) }
        compose.waitUntil(90_000) { model.payrollController.state.value?.configuration != null && model.payrollController.state.value?.loading != true }
        compose.runOnIdle { activeModel.payrollController.openExact("2030-07", "mine", qa.arg("payrollId")) }
        compose.waitUntil(90_000) { model.payrollController.state.value?.detail != null && model.payrollController.state.value?.loading != true }
        compose.runOnIdle { activeModel.payrollController.tab(PayrollTab.LINES) }
        compose.waitUntil(90_000) { model.payrollController.state.value?.lines != null && model.payrollController.state.value?.loading != true }
        val row = model.payrollController.state.value!!.lines!!.items.single { it.category == "allowance" }
        assertEquals(100L, row.amountCents)
        val app = compose.activity.application as WorkPassApplication
        val prior = app.languages.currentState().selected
        try {
            for ((language, expected) in listOf(AppLanguage.CHINESE to "餐饮津贴", AppLanguage.BENGALI to "খাবার ভাতা", AppLanguage.TAMIL to "Meal allowance")) {
                compose.activityRule.scenario.onActivity { app.languages.select(language, it) }
                compose.waitUntil(30_000) { app.languages.currentState().effective == language }
                tag("payroll-detail").performScrollToNode(hasTestTag("payroll-line-label-${row.id}"))
                tag("payroll-line-label-${row.id}").assertTextEquals(expected).assertIsDisplayed()
            }
        } finally {
            compose.activityRule.scenario.onActivity { app.languages.select(prior, it) }
        }
    }
}
