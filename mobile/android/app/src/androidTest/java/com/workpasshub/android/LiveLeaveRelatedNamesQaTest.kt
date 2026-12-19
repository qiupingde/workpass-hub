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

/** Read-only verification against a dedicated synthetic tenant and real local API. */
@RunWith(AndroidJUnit4::class)
class LiveLeaveRelatedNamesQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val languages get() = (compose.activity.application as WorkPassApplication).languages
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private var previous: AppLanguage? = null
    private fun tag(value: String) = compose.onNodeWithTag(value)
    @After fun restore() { previous?.let { lang -> compose.activityRule.scenario.onActivity { languages.select(lang, it) } } }

    @Test fun linkedLeaveShowsSnapshotTranslationAndLegacyFallback() {
        previous = languages.currentState().selected
        compose.activityRule.scenario.onActivity { languages.select(AppLanguage.CHINESE, it) }
        compose.waitUntil(20_000) { languages.currentState().effective == AppLanguage.CHINESE }
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
        if (model.state.value.boot != null) {
            compose.runOnIdle { model.signOut() }
            compose.waitUntil(90_000) { model.state.value.boot == null && !model.state.value.busy }
        }
        if (model.tenantLogin.state.value.selected != null) tag("login-change-company").performScrollTo().performClick()
        tag("login-company-search").performTextReplacement("JOURNEY2026")
        compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
        assertFalse(model.tenantLogin.state.value.searchFailed)
        tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
        tag("login-employee-number").performTextReplacement(qa.arg("workerNumber"))
        tag("login-password").performTextReplacement(qa.arg("password"))
        tag("login-password").performImeAction()
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot != null || model.state.value.error != null) }
        assertNull(model.state.value.error)
        for ((id, expected, image) in listOf(Triple(qa.arg("translated"), "演练年假", "linked-leave-translated"), Triple(qa.arg("legacy"), "Synthetic policy", "linked-leave-legacy"))) {
            compose.runOnIdle { model.entitlementController.leave(id, "mine") }
            compose.waitUntil(90_000) { model.entitlementController.state.value?.let { !it.loading && (it.leave != null || it.error != null) } == true }
            assertNull(model.entitlementController.state.value!!.error)
            assertEquals(id, model.entitlementController.state.value!!.leave!!.id)
            tag("entitlement-screen").performScrollToNode(hasText(expected))
            compose.onNodeWithText(expected).assertIsDisplayed()
            qa.screenshot(image)
        }
        compose.runOnIdle { model.entitlementController.clear() }
        for ((id, expected, image) in listOf(Triple(qa.arg("translated"), "演练年假", "conflict-leave-translated"), Triple(qa.arg("legacy"), "Synthetic policy", "conflict-leave-legacy"))) {
            compose.runOnIdle { model.conflictController.open("leave", id) }
            compose.waitUntil(90_000) { model.state.value.conflicts?.result != null || model.state.value.error != null }
            assertNull(model.state.value.error)
            val source = model.state.value.conflicts!!.result!!.source
            assertEquals(id, source.id)
            assertTrue(source.mayOpen)
            compose.runOnIdle { model.conflictController.openRecord(source) }
            compose.waitUntil(90_000) { model.state.value.conflicts?.let { it.leave != null || it.unavailable } == true || model.state.value.error != null }
            assertNull(model.state.value.error)
            assertEquals(id, model.state.value.conflicts!!.leave!!.id)
            tag("conflict-detail-list").performScrollToNode(hasText(expected))
            compose.onNodeWithText(expected).assertIsDisplayed()
            qa.screenshot(image)
        }
    }
}
