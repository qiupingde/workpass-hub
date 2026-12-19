package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.i18n.AppLanguage
import com.workpasshub.android.ui.WorkPassViewModel
import org.junit.After
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Dedicated synthetic account, isolated server and a previously prepared pending request. */
@RunWith(AndroidJUnit4::class)
class LiveLeaveApprovalAvailabilityQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private val languages get() = (compose.activity.application as WorkPassApplication).languages
    private var previous: AppLanguage? = null
    private fun tag(value: String) = compose.onNodeWithTag(value)
    @After fun restore() { previous?.let { language -> compose.activityRule.scenario.onActivity { languages.select(language, it) } } }

    @Test fun employeeChecksPendingApprovalAgainstRealService() {
        previous = languages.currentState().selected
        compose.activityRule.scenario.onActivity { languages.select(AppLanguage.ENGLISH, it) }
        compose.waitUntil(20_000) { languages.currentState().effective == AppLanguage.ENGLISH }
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
        if (model.tenantLogin.state.value.selected != null) tag("login-change-company").performScrollTo().performClick()
        tag("login-company-search").performTextReplacement(qa.arg("companyCode"))
        compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
        assertFalse(model.tenantLogin.state.value.searchFailed)
        tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
        tag("login-employee-number").performTextReplacement(qa.arg("employeeNumber"))
        tag("login-password").performTextReplacement(qa.arg("password")); tag("login-password").performImeAction()
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot != null || model.state.value.error != null) }
        assertNull(model.state.value.error)
        compose.runOnIdle { model.openLeaves("mine") }
        val requestId = qa.arg("requestId")
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.leavePage.items.any { it.id == requestId } || model.state.value.error != null) }
        assertNull(model.state.value.error)
        assertEquals("pending", model.state.value.leavePage.items.single { it.id == requestId }.status)
        tag("leave-approval-help-$requestId").performScrollTo().performClick()
        tag("leave-approval-check-$requestId").performScrollTo().performClick()
        compose.waitUntil(90_000) { compose.onAllNodesWithTag("leave-approval-result-$requestId").fetchSemanticsNodes().isNotEmpty() }
        val expected = if (qa.arg("expected") == "needs_attention") R.string.leave_approval_needs_attention else R.string.leave_approval_not_detected
        qa.node(expected).performScrollTo().assertIsDisplayed()
        compose.runOnIdle { model.signOut() }
    }
    @Test fun employeeRefreshesAfterRealServiceConflict() {
        previous = languages.currentState().selected
        compose.activityRule.scenario.onActivity { languages.select(AppLanguage.ENGLISH, it) }
        compose.waitUntil(20_000) { languages.currentState().effective == AppLanguage.ENGLISH }
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
        if (model.tenantLogin.state.value.selected != null) tag("login-change-company").performScrollTo().performClick()
        tag("login-company-search").performTextReplacement(qa.arg("companyCode"))
        compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
        assertFalse(model.tenantLogin.state.value.searchFailed)
        tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
        tag("login-employee-number").performTextReplacement(qa.arg("employeeNumber"))
        tag("login-password").performTextReplacement(qa.arg("password")); tag("login-password").performImeAction()
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot != null || model.state.value.error != null) }
        assertNull(model.state.value.error)
        compose.runOnIdle { model.openLeaves("mine") }
        val requestId = qa.arg("requestId")
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.leavePage.items.any { it.id == requestId } || model.state.value.error != null) }
        assertNull(model.state.value.error)
        tag("leave-approval-help-$requestId").performScrollTo().performClick()
        tag("leave-approval-check-$requestId").performScrollTo().performClick()
        qa.waitFor(R.string.leave_approval_changed)
        qa.node(R.string.leave_approval_changed).performScrollTo().assertIsDisplayed()
        tag("leave-approval-refresh-$requestId").performScrollTo().performClick()
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && model.state.value.leavePage.items.any { it.id == requestId } }
        assertNull(model.state.value.error)
        if (compose.onAllNodesWithTag("leave-approval-check-$requestId").fetchSemanticsNodes().isEmpty()) tag("leave-approval-help-$requestId").performScrollTo().performClick()
        tag("leave-approval-check-$requestId").performScrollTo().performClick()
        qa.waitFor(R.string.leave_approval_not_detected)
        qa.node(R.string.leave_approval_not_detected).performScrollTo().assertIsDisplayed()
        compose.runOnIdle { model.signOut() }
    }

}
