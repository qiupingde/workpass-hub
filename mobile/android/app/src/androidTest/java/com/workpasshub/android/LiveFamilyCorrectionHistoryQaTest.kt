package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.workpasshub.android.ui.WorkPassViewModel
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Dedicated local service, test gate and synthetic employee; no real people or production. */
@RunWith(AndroidJUnit4::class)
class LiveFamilyCorrectionHistoryQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private fun tag(value: String) = compose.onNodeWithTag(value)
    private fun find(value: String) = compose.waitUntil(90_000) { compose.onAllNodesWithTag(value).fetchSemanticsNodes().isNotEmpty() }
    @Test fun employeeReadsOwnApprovedCorrection() {
        require(InstrumentationRegistry.getArguments().getString("familyHistoryLive") == "true")
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
        assertNull("Use an isolated emulator without a signed-in account", model.state.value.boot)
        try {
            if (model.tenantLogin.state.value.selected != null) tag("login-change-company").performScrollTo().performClick()
            tag("login-company-search").performTextReplacement(qa.arg("companyCode"))
            compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
            assertFalse(model.tenantLogin.state.value.searchFailed)
            tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
            tag("login-employee-number").performTextReplacement(qa.arg("employeeNumber"))
            tag("login-password").performTextReplacement(qa.arg("password")); tag("login-password").performImeAction()
            compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot != null || model.state.value.error != null) }
            assertNull(model.state.value.error)
            qa.nav("profile"); tag("open-family").performScrollTo().performClick()
            compose.waitUntil(90_000) { model.familyController.state.value?.let { !it.loading && (it.loaded || it.error) } == true }
            assertTrue(model.familyController.state.value!!.correctionsAvailable)
            tag("family-history-closed").performScrollTo().performClick()
            compose.waitUntil(90_000) { model.familyController.state.value?.let { !it.historyLoading && it.historyStatus == "closed" } == true }
            val id = qa.arg("requestId")
            find("family-correction-view-$id"); tag("family-correction-view-$id").performScrollTo().performClick()
            compose.waitUntil(90_000) { model.familyController.state.value?.historyDetail?.id == id }
            val detail = hasAnyAncestor(hasTestTag("family-correction-detail"))
            compose.onNode(detail and hasText("Synthetic employee correction")).performScrollTo().assertIsDisplayed()
            compose.onNode(detail and hasText("Synthetic independent review")).performScrollTo().assertIsDisplayed()
            qa.screenshot("family-correction-history-live")
        } finally {
            compose.runOnIdle { model.familyController.clear(); model.signOut() }
        }
    }
}
