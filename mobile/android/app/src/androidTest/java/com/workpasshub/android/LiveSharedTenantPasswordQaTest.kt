package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.ui.Destination
import com.workpasshub.android.ui.WorkPassViewModel
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Synthetic shared account: employee in company A, HR in B, no employee login issued in B. */
@RunWith(AndroidJUnit4::class)
class LiveSharedTenantPasswordQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model get() = compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] }
    private fun tag(name: String) = compose.onNodeWithTag(name)
    private fun idle() = compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
    private fun login(password: String) {
        tag("login-employee-number").performTextReplacement(qa.arg("employeeNumber")); tag("login-password").performTextReplacement(password)
        tag("login-password").performImeAction(); idle()
    }
    private fun company(name: String, id: String) {
        tag("company-account-settings").performScrollTo().performClick()
        compose.onNodeWithText(name).performClick()
        compose.waitUntil(90_000) { !model.state.value.busy && model.state.value.boot?.company?.id == id }
    }
    private fun openSecurity() {
        compose.onNodeWithText(compose.activity.getString(R.string.account_security)).performScrollTo().performClick()
        tag("own-password-open").performScrollTo().performClick()
    }
    @Test fun wrongTenantGetsRecoveryGuidanceAndCanChangeInIssuedTenant() {
        val initial=qa.arg("password"); val replacement="SyntheticTenantPassword2026!"
        idle(); if(model.tenantLogin.state.value.selected!=null) tag("login-change-company").performScrollTo().performClick()
        tag("login-company-search").performTextReplacement(qa.arg("companySearch"))
        compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
        tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick(); login(initial)
        assertEquals("employee",model.state.value.boot!!.membership!!.role)
        val companyA=model.state.value.boot!!.company!!.name; val active=model
        compose.runOnIdle { active.navigate(Destination.PROFILE) }
        company(qa.arg("secondCompanyName"),qa.arg("secondCompanyId"))
        assertEquals("hr",model.state.value.boot!!.membership!!.role)
        compose.runOnIdle { active.navigate(Destination.PROFILE) }
        openSecurity()
        tag("own-password-current").performTextReplacement(initial); tag("own-password-new").performTextReplacement(replacement)
        tag("own-password-confirm").performTextReplacement(replacement); tag("own-password-submit").performClick(); idle()
        assertEquals("current_password_unverified",model.state.value.error)
        assertEquals(qa.arg("secondCompanyId"),model.state.value.boot!!.company!!.id)
        compose.onNodeWithText(compose.activity.getString(R.string.current_password_unverified)).assertIsDisplayed()
        compose.onNodeWithText(compose.activity.getString(R.string.ok)).performClick()
        compose.onNodeWithText(compose.activity.getString(R.string.cancel)).performClick()
        company(companyA,qa.arg("companyId"))
        assertEquals("employee",model.state.value.boot!!.membership!!.role)
        compose.runOnIdle { active.navigate(Destination.PROFILE) }
        // Re-enter the section if switching identity reset its expansion state.
        if (compose.onAllNodesWithTag("own-password-open").fetchSemanticsNodes().isEmpty())
            compose.onNodeWithText(compose.activity.getString(R.string.account_security)).performScrollTo().performClick()
        tag("own-password-open").performScrollTo().performClick()
        tag("own-password-current").performTextReplacement(initial); tag("own-password-new").performTextReplacement(replacement)
        tag("own-password-confirm").performTextReplacement(replacement); tag("own-password-submit").performClick(); idle()
        assertNull(model.state.value.error)
        tag("own-password-current").assertDoesNotExist()
        compose.runOnIdle { active.signOut() }; idle(); login(initial)
        assertNull(model.state.value.boot); assertEquals("employee_login_error",model.state.value.error)
        compose.onNodeWithText(compose.activity.getString(R.string.ok)).performClick(); login(replacement)
        assertNotNull(model.state.value.boot)
    }
}
