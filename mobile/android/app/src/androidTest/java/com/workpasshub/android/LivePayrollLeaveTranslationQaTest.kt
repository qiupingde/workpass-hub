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
class LivePayrollLeaveTranslationQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model get() = compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] }
    private fun tag(value: String) = compose.onNodeWithTag(value)

    @Test fun publishedLeaveNameFollowsLanguageAndFallsBack() {
        assumeTrue(qa.args.getString("leaveLabelLive") == "true")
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
        compose.runOnIdle { activeModel.payrollController.tab(PayrollTab.LEAVE) }
        compose.waitUntil(90_000) { model.payrollController.state.value?.detail?.leaveSnapshot != null && model.payrollController.state.value?.loading != true }
        val oldSnapshot = qa.args.getString("oldSnapshot") == "true"
        val row = model.payrollController.state.value!!.detail!!.leaveSnapshot!!.balances.single { it.year == 2030 }
        assertEquals(if (oldSnapshot) 500L else 960L, row.availableTicks)
        if (oldSnapshot) assertTrue(row.policyNameTranslations.isEmpty()) else assertEquals("合成年假", row.policyNameTranslations["zh"])
        val app = compose.activity.application as WorkPassApplication
        val prior = app.languages.currentState().selected
        try {
            val languages = if (oldSnapshot) listOf(AppLanguage.CHINESE to "Synthetic annual leave", AppLanguage.BENGALI to "Synthetic annual leave")
              else listOf(AppLanguage.CHINESE to "合成年假", AppLanguage.BENGALI to "পরীক্ষামূলক বার্ষিক ছুটি", AppLanguage.TAMIL to "Synthetic annual leave")
            for ((language, expected) in languages) {
                compose.activityRule.scenario.onActivity { app.languages.select(language, it) }
                compose.waitUntil(30_000) { app.languages.currentState().effective == language }
                tag("payroll-detail").performScrollToNode(hasText(expected))
                compose.onAllNodesWithText(expected).onFirst().assertIsDisplayed()
            }
        } finally {
            compose.activityRule.scenario.onActivity { app.languages.select(prior, it) }
        }
    }
}
