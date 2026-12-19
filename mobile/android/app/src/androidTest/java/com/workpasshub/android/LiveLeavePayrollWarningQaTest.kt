package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.i18n.AppLanguage
import com.workpasshub.android.ui.WorkPassViewModel
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Dedicated synthetic tenant and payroll; previews only, with no submission. */
@RunWith(AndroidJUnit4::class)
class LiveLeavePayrollWarningQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private fun tag(value: String) = compose.onNodeWithTag(value)

    @Test fun employeePreviewsProtectedAndUnprotectedDates() {
        val languages = (compose.activity.application as WorkPassApplication).languages
        compose.activityRule.scenario.onActivity { languages.select(AppLanguage.ENGLISH, it) }
        compose.waitUntil(90_000) { languages.currentState().effective == AppLanguage.ENGLISH && !model.state.value.loading && !model.state.value.busy }
        if (model.tenantLogin.state.value.selected != null) tag("login-change-company").performScrollTo().performClick()
        tag("login-company-search").performTextReplacement(qa.arg("companyCode"))
        compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
        assertFalse(model.tenantLogin.state.value.searchFailed)
        tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
        tag("login-employee-number").performTextReplacement(qa.arg("employeeNumber"))
        tag("login-password").performTextReplacement(qa.arg("password")); tag("login-password").performImeAction()
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot != null || model.state.value.error != null) }
        assertNull(model.state.value.error)
        qa.nav("leave")
        compose.runOnIdle { model.newLeave() }
        compose.waitUntil(90_000) { model.state.value.leaveDraft != null && !model.state.value.busy }

        fun preview(date: String) {
            compose.runOnIdle {
                val draft = model.state.value.leaveDraft!!
                model.updateLeave(draft.copy(policyId = qa.arg("policyId"), leaveType = "unpaid", startOn = date, endOn = date, unit = "day"))
                model.previewLeave()
            }
            compose.waitUntil(90_000) { !model.state.value.busy && (model.state.value.leavePreview != null || model.state.value.error != null) }
            assertNull(model.state.value.error)
        }
        val warning = "These dates overlap approved payroll. Contact HR or payroll before final approval."
        preview("2030-09-10")
        assertTrue(model.state.value.leavePreview!!.payrollProtected)
        compose.onNodeWithText(warning).performScrollTo().assertIsDisplayed()
        preview("2030-10-10")
        assertFalse(model.state.value.leavePreview!!.payrollProtected)
        compose.onNodeWithText(warning).assertDoesNotExist()
    }
}
