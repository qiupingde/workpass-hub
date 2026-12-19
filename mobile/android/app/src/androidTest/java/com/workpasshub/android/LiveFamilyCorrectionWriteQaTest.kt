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

/** Opt-in only: a disposable synthetic tenant, isolated emulator and test-only service. */
@RunWith(AndroidJUnit4::class)
class LiveFamilyCorrectionWriteQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private fun tag(value: String) = compose.onNodeWithTag(value)
    private fun waitFamily() = compose.waitUntil(90_000) { model.familyController.state.value?.let { !it.loading && !it.historyLoading && !it.actionLoading } == true }
    @Test fun employeeSubmitsAndWithdrawsWithoutChangingFamilyRecord() {
        require(InstrumentationRegistry.getArguments().getString("familyWriteLive") == "true")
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
            qa.nav("profile"); tag("open-family").performScrollTo().performClick(); waitFamily()
            assertTrue(model.familyController.state.value!!.writeAvailable)
            val member = model.familyController.state.value!!.items.single()
            val oldName = member.name
            tag("family-write-edit-${member.id}").performScrollTo().performClick()
            tag("family-write-name").performScrollTo().performTextReplacement("Synthetic mobile correction")
            tag("family-write-reason").performScrollTo().performTextReplacement("Synthetic mobile request")
            tag("family-write-submit").assertIsEnabled().performClick(); waitFamily()
            assertNull(model.familyController.state.value!!.pending)
            assertEquals("confirmed", model.familyController.state.value!!.actionNotice)
            assertEquals(oldName, model.familyController.state.value!!.items.single().name)
            tag("family-history-pending").performScrollTo().performClick(); waitFamily()
            val request = model.familyController.state.value!!.history.single()
            tag("family-correction-view-${request.id}").performScrollTo().performClick(); waitFamily()
            assertEquals("Synthetic mobile correction", model.familyController.state.value!!.historyDetail!!.proposed.name)
            tag("family-write-cancel").performClick()
            tag("family-write-cancel-reason").performTextReplacement("Synthetic employee withdrawal")
            tag("family-write-cancel-submit").performClick(); waitFamily()
            assertNull(model.familyController.state.value!!.pending)
            assertEquals("confirmed", model.familyController.state.value!!.actionNotice)
            assertEquals(oldName, model.familyController.state.value!!.items.single().name)
            tag("family-history-closed").performScrollTo().performClick(); waitFamily()
            assertEquals("cancelled", model.familyController.state.value!!.history.single { it.id == request.id }.status)
            tag("family-correction-view-${request.id}").performScrollTo().performClick(); waitFamily()
            assertEquals("Synthetic employee withdrawal", model.familyController.state.value!!.historyDetail!!.review!!.reason)
            qa.screenshot("family-correction-cancel-live")
        } finally { compose.runOnIdle { model.familyController.clear(); model.signOut() } }
    }
}
