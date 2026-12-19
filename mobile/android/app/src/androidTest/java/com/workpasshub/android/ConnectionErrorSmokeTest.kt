package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.ui.WorkPassViewModel
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Since 0.15.0 the service address is fixed at build time (no in-app address field), so the host
 * makes the service unreachable instead: run with `adb reverse --remove tcp:3108`. With
 * `connectionRecovery=true` the host restores the reverse while the test keeps retrying.
 */
@RunWith(AndroidJUnit4::class)
class ConnectionErrorSmokeTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    @Test fun unreachableLocalServiceShowsErrorAndAllowsRetry() {
        fun node(id: Int) = compose.onNodeWithText(compose.activity.getString(id))
        val ui = QaUi(compose)
        val model = compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] }
        compose.waitUntil(30_000) { !model.state.value.loading && !model.state.value.busy }
        if (model.tenantLogin.state.value.selected != null) compose.onNodeWithTag("login-change-company").performScrollTo().performClick()
        val query = ui.args.getString("companyName") ?: "QA Android"
        compose.onNodeWithTag("login-company-search").performScrollTo().performTextReplacement(query)
        compose.waitUntil(25_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
        assertTrue("The service answered; remove adb reverse tcp:3108 before this test", model.tenantLogin.state.value.searchFailed)
        node(R.string.company_search_failed).assertIsDisplayed()
        compose.onAllNodes(hasTestTag("login-employee-number")).assertCountEquals(0)
        assertTrue(model.tenantLogin.state.value.companies.isEmpty())
        ui.screenshot("unreachable-service")
        node(R.string.refresh).performScrollTo().assertIsEnabled()
        if (ui.args.getString("connectionRecovery") == "true") {
            compose.waitUntil(120_000) {
                val state = model.tenantLogin.state.value
                if (state.searchFailed) compose.onNodeWithText(compose.activity.getString(R.string.refresh)).performClick()
                else if (!state.searching && state.searched) return@waitUntil true
                Thread.sleep(2_000); false
            }
            assertFalse(model.tenantLogin.state.value.searchFailed)
            node(R.string.company_search_failed).assertDoesNotExist()
            ui.login(); ui.screenshot("service-recovered-home"); ui.logout()
        }
    }
}
