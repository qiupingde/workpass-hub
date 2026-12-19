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

@RunWith(AndroidJUnit4::class)
class LiveFaceSitePaginationQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private fun tag(value: String) = compose.onNodeWithTag(value)

    @Test fun changedSiteListDoesNotKeepTheOldSelection() {
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
        if (model.tenantLogin.state.value.selected != null) tag("login-change-company").performScrollTo().performClick()
        tag("login-company-search").performTextReplacement("JOURNEY2026")
        compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
        assertFalse(model.tenantLogin.state.value.searchFailed)
        tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
        tag("login-employee-number").performTextReplacement(qa.arg("employeeNumber"))
        tag("login-password").performTextReplacement(qa.arg("password"))
        tag("login-password").performImeAction()
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot != null || model.state.value.error != null) }
        assertNull(model.state.value.error)
        compose.runOnIdle { model.beginFace("clock_in") }
        compose.waitUntil(90_000) { model.state.value.faceSites.discovery != null || model.state.value.error != null }
        assertNull(model.state.value.error)
        val first = model.state.value.faceSites
        assertEquals(50, first.discovery!!.items.size)
        assertTrue(first.discovery!!.total > 50)
        if (qa.arg("changed") == "legacy") assertNull(first.discovery!!.snapshot) else assertNotNull(first.discovery!!.snapshot)
        assertNotNull(first.selectedId)
        assertTrue(first.canContinue)
        if (qa.arg("changed") == "legacy") {
            qa.node(R.string.attendance_sites_server_upgrade).performScrollTo().assertIsDisplayed()
            tag("face-site-more").performScrollTo().assertIsNotEnabled()
            tag("face-site-continue").performScrollTo().assertIsEnabled()
            assertEquals(first.selectedId, model.state.value.faceSites.selectedId)
            return
        }
        tag("face-site-more").performScrollTo().performClick()
        compose.waitUntil(90_000) { !model.state.value.busy && (model.state.value.faceSites.selectionExpired || model.state.value.faceSites.discovery?.page == 2) }
        val result = model.state.value.faceSites
        if (qa.arg("changed") == "true") {
            assertTrue(result.selectionExpired)
            assertNull(result.discovery)
            assertNull(result.selectedId)
            assertFalse(result.canContinue)
            tag("face-site-continue").performScrollTo().assertIsNotEnabled()
            qa.node(R.string.attendance_sites_selected_unavailable).assertIsDisplayed()
        } else {
            assertFalse(result.selectionExpired)
            assertEquals(2, result.discovery!!.page)
            assertEquals(result.discovery!!.total, result.discovery!!.items.size)
            assertEquals(first.selectedId, result.selectedId)
        }
    }
}
