package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.ui.Destination
import com.workpasshub.android.ui.WorkPassViewModel
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Two synthetic companies and accounts on an explicitly isolated service. */
@RunWith(AndroidJUnit4::class)
class LiveTenantRememberQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private fun tag(value: String) = compose.onNodeWithTag(value)

    @Test fun remembersCompanyAndAddsAnotherThroughProfile() {
        assumeTrue(qa.args.getString("tenantRememberLive") == "true")
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
        assertNull(model.tenantLogin.state.value.selected)
        fun chooseCompany(search: String, id: String) {
            tag("login-company-search").performScrollTo().performTextReplacement(search)
            compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
            assertFalse(model.tenantLogin.state.value.searchFailed)
            tag("login-company-$id").performScrollTo().performClick()
        }
        fun login(number: String, id: String) {
            tag("login-employee-number").performScrollTo().performTextReplacement(number)
            tag("login-password").performScrollTo().performTextReplacement(qa.arg("password"))
            tag("login-password").performImeAction()
            compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot != null || model.state.value.error != null) }
            assertNull(model.state.value.error)
            assertEquals(id, model.state.value.boot?.company?.id)
        }
        chooseCompany(qa.arg("companySearch"), qa.arg("companyId"))
        login(qa.arg("employeeNumber"), qa.arg("companyId"))
        compose.runOnIdle { model.navigate(Destination.PAYROLL) }
        compose.waitUntil(90_000) { model.payrollController.state.value?.configuration != null && model.payrollController.state.value?.loading != true }
        compose.runOnIdle { model.payrollController.openExact("2030-05", "mine", qa.arg("payrollId")) }
        compose.waitUntil(90_000) { model.payrollController.state.value?.detail != null && model.payrollController.state.value?.loading != true }
        fun switchFromProfile(name: String, expectedId: String) {
            compose.runOnIdle { model.navigate(Destination.PROFILE) }
            tag("company-account-settings").performScrollTo().performClick()
            compose.onNodeWithText(name).performClick()
            compose.waitUntil(90_000) { !model.state.value.busy && model.state.value.boot?.company?.id == expectedId }
        }
        switchFromProfile("Synthetic Second Company", qa.arg("secondCompanyId"))
        assertEquals(qa.arg("secondPersonId"), model.state.value.boot?.membership?.personId)
        assertNull(model.payrollController.state.value?.detail)
        switchFromProfile("Synthetic quantity fixture", qa.arg("companyId"))
        assertNull(model.payrollController.state.value?.detail)
        compose.runOnIdle { model.signOut() }
        compose.waitUntil(90_000) { !model.state.value.busy && model.state.value.boot == null }
        assertEquals(qa.arg("companyId"), model.tenantLogin.state.value.selected?.id)
        tag("login-selected-company").assertExists()
        tag("login-company-search").assertDoesNotExist()
        Thread.sleep(11_000) // Respect the service's real sign-in rate limit.
        login(qa.arg("employeeNumber"), qa.arg("companyId"))
        compose.runOnIdle { model.navigate(Destination.PROFILE) }
        tag("company-account-settings").performScrollTo().performClick()
        tag("company-join-other").performScrollTo().performClick()
        compose.onNodeWithText(qa.text(R.string.join_other_company)).performClick()
        compose.waitUntil(90_000) { !model.state.value.busy && model.state.value.boot == null }
        assertNull(model.tenantLogin.state.value.selected)
        chooseCompany(qa.arg("secondCompanySearch"), qa.arg("secondCompanyId"))
        Thread.sleep(11_000)
        login(qa.arg("secondEmployeeNumber"), qa.arg("secondCompanyId"))
        assertEquals(qa.arg("secondPersonId"), model.state.value.boot?.membership?.personId)
        compose.runOnIdle { model.signOut() }
        compose.waitUntil(90_000) { !model.state.value.busy && model.state.value.boot == null }
        assertEquals(qa.arg("secondCompanyId"), model.tenantLogin.state.value.selected?.id)
        tag("login-selected-company").assertExists()
        tag("login-company-search").assertDoesNotExist()
    }

    /** Run separately after the first test, with the isolated app force-stopped. */
    @Test fun rememberedCompanySurvivesProcessStop() {
        assumeTrue(qa.args.getString("tenantRestartLive") == "true")
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
        assertNull(model.state.value.boot)
        assertEquals(qa.arg("secondCompanyId"), model.tenantLogin.state.value.selected?.id)
        tag("login-selected-company").assertExists()
        tag("login-company-search").assertDoesNotExist()
        tag("login-employee-number").performScrollTo().performTextReplacement(qa.arg("secondEmployeeNumber"))
        tag("login-password").performScrollTo().performTextReplacement(qa.arg("password"))
        tag("login-password").performImeAction()
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot != null || model.state.value.error != null) }
        assertNull(model.state.value.error)
        assertEquals(qa.arg("secondCompanyId"), model.state.value.boot?.company?.id)
        assertEquals(qa.arg("secondPersonId"), model.state.value.boot?.membership?.personId)
    }

    /** Run after the restart login stage, with the isolated app force-stopped again. */
    @Test fun authenticatedCompanyRestoresAfterProcessStop() {
        assumeTrue(qa.args.getString("tenantSessionRestartLive") == "true")
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot != null || model.state.value.error != null) }
        assertNull(model.state.value.error)
        assertEquals(qa.arg("secondCompanyId"), model.state.value.boot?.company?.id)
        assertEquals(qa.arg("secondPersonId"), model.state.value.boot?.membership?.personId)
        tag("login-company-search").assertDoesNotExist()
        tag("login-employee-number").assertDoesNotExist()
    }

    /** The local QA proxy holds one successful old-company payroll response. */
    @Test fun delayedPayrollDoesNotCrossCompanySwitch() {
        assumeTrue(qa.args.getString("tenantDelayLive") == "true")
        fun control(path: String): String = java.net.URL("http://127.0.0.1:3671/__qa/$path").readText()
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
        tag("login-company-search").performScrollTo().performTextReplacement(qa.arg("companySearch"))
        compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
        assertFalse(model.tenantLogin.state.value.searchFailed)
        tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
        tag("login-employee-number").performScrollTo().performTextReplacement(qa.arg("employeeNumber"))
        tag("login-password").performScrollTo().performTextReplacement(qa.arg("password"))
        tag("login-password").performImeAction()
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot != null || model.state.value.error != null) }
        assertNull(model.state.value.error)
        assertEquals(qa.arg("companyId"), model.state.value.boot?.company?.id)
        compose.runOnIdle { model.navigate(Destination.PAYROLL) }
        compose.waitUntil(90_000) { model.payrollController.state.value?.configuration != null && model.payrollController.state.value?.loading != true }
        compose.runOnIdle { model.payrollController.openExact("2030-05", "mine", qa.arg("payrollId")) }
        val deadline = System.currentTimeMillis() + 30_000
        while (System.currentTimeMillis() < deadline && !control("status").contains("\"held\":true")) Thread.sleep(100)
        assertTrue("Proxy did not receive a successful old-company response", control("status").contains("\"held\":true"))
        compose.runOnIdle { model.switchCompany(qa.arg("secondCompanyId")) }
        compose.waitUntil(90_000) { !model.state.value.busy && model.state.value.boot?.company?.id == qa.arg("secondCompanyId") }
        assertEquals(qa.arg("secondPersonId"), model.state.value.boot?.membership?.personId)
        assertNull(model.payrollController.state.value?.detail)
        assertTrue(control("release").contains("\"released\":true"))
        Thread.sleep(2_000)
        compose.runOnIdle { assertEquals(qa.arg("secondCompanyId"), model.state.value.boot?.company?.id); assertNull(model.payrollController.state.value?.detail) }
    }
}
