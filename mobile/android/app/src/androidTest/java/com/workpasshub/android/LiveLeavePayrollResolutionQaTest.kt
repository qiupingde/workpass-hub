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

/** Reads a prior synthetic employee application after independent correction approval. */
@RunWith(AndroidJUnit4::class)
class LiveLeavePayrollResolutionQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private fun tag(value: String) = compose.onNodeWithTag(value)

    @Test fun employeeReadsOwnApprovedApplication() {
        val languages = (compose.activity.application as WorkPassApplication).languages
        compose.activityRule.scenario.onActivity { languages.select(AppLanguage.ENGLISH, it) }
        compose.waitUntil(90_000) { languages.currentState().effective == AppLanguage.ENGLISH && !model.state.value.loading && !model.state.value.busy }
        tag("login-company-search").performTextReplacement(qa.arg("companyCode"))
        compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
        assertFalse(model.tenantLogin.state.value.searchFailed)
        tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
        tag("login-employee-number").performTextReplacement(qa.arg("employeeNumber"))
        tag("login-password").performTextReplacement(qa.arg("password")); tag("login-password").performImeAction()
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot != null || model.state.value.error != null) }
        assertNull(model.state.value.error)
        compose.runOnIdle { model.openLeaves("mine") }
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.leavePage.items.any { it.id == qa.arg("requestId") } || model.state.value.error != null) }
        assertNull(model.state.value.error)
        val row = model.state.value.leavePage.items.single { it.id == qa.arg("requestId") }
        assertEquals("approved", row.status)
        assertEquals("Synthetic payroll protected application", row.reason)
        compose.onNodeWithText(row.reason).performScrollTo().assertIsDisplayed()
        compose.onAllNodesWithText(qa.text(R.string.status_approved)).onLast().assertIsDisplayed()
    }
}
