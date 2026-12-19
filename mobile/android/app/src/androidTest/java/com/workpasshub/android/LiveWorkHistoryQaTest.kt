package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.ui.WorkPassViewModel
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Local isolated HR service with synthetic data; no production records. */
@RunWith(AndroidJUnit4::class)
class LiveWorkHistoryQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private fun tag(value: String) = compose.onNodeWithTag(value)
    @Test fun employeeViewsOnlyOwnWorkHistory() {
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
        if (model.tenantLogin.state.value.selected != null) tag("login-change-company").performScrollTo().performClick()
        tag("login-company-search").performTextReplacement("JOURNEY2026")
        compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
        assertFalse(model.tenantLogin.state.value.searchFailed)
        tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
        tag("login-employee-number").performTextReplacement(qa.arg("employeeNumber"))
        tag("login-password").performTextReplacement(qa.arg("password")); tag("login-password").performImeAction()
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot != null || model.state.value.error != null) }
        assertNull(model.state.value.error)
        tag("nav-profile").performClick()
        tag("open-work-history").performScrollTo().performClick()
        compose.waitUntil(90_000) { model.workHistoryController.state.value?.let { !it.loading && (it.loaded || it.error) } == true }
        val state = requireNotNull(model.workHistoryController.state.value)
        assertFalse(state.error); assertEquals(2, state.items.size)
        compose.onNodeWithText("Synthetic electrician").performScrollTo().assertIsDisplayed()
        compose.onNodeWithText("Synthetic supervisor").performScrollTo().assertIsDisplayed()
        compose.onNodeWithText("HR private note").assertDoesNotExist()
        assertTrue(state.items.all { it.issuer == "Synthetic employer" })
        qa.screenshot("own-work-history")
    }
}
