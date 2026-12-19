package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.i18n.AppLanguage
import com.workpasshub.android.ui.WorkPassViewModel
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Run only with a frozen pre-identity APK and an isolated upgraded service. */
@RunWith(AndroidJUnit4::class)
class LiveContactLegacyCompatibilityQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model get() = compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] }
    private fun tag(value: String) = compose.onNodeWithTag(value)

    @Test fun oldClientFailsClosedWhenCreatingContactRequest() {
        assumeTrue(qa.args.getString("contactLegacyLive") == "true")
        val app = compose.activity.application as WorkPassApplication
        compose.activityRule.scenario.onActivity { app.languages.select(AppLanguage.CHINESE, it) }
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
        if (model.tenantLogin.state.value.selected != null) tag("login-change-company").performScrollTo().performClick()
        tag("login-company-search").performTextReplacement(qa.arg("companySearch"))
        compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
        assertFalse(model.tenantLogin.state.value.searchFailed)
        tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
        tag("login-employee-number").performTextReplacement(qa.arg("workerNumber"))
        tag("login-password").performTextReplacement(qa.arg("password")); tag("login-password").performImeAction()
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot != null || model.state.value.error != null) }
        assertNull(model.state.value.error)
        qa.nav("profile"); tag("open-contact").performScrollTo().performClick()
        compose.waitUntil(90_000) { model.contactController.state.value?.let { !it.loading && (it.profile != null || it.error != null) } == true }
        assertNull(model.contactController.state.value!!.error)
        assertNotEquals("81112222", model.contactController.state.value!!.profile!!.phone)
        tag("contact-edit").performScrollTo().performClick()
        tag("contact-field-phone").performScrollTo().performTextReplacement("81112222")
        tag("contact-reason").performScrollTo().performTextReplacement("Synthetic legacy compatibility")
        tag("contact-submit").assertIsEnabled().performClick()
        compose.waitUntil(90_000) { model.contactController.state.value?.let { !it.loading && it.error != null } == true }
        val state = model.contactController.state.value!!
        assertEquals("uncertain", state.error)
        assertNotNull(state.pending)
        assertFalse(state.pending!!.data.containsKey("expectedPersonId"))
        assertFalse(state.items.any { it.status == "pending" })
        tag("contact-retry").performScrollTo().assertIsDisplayed()
        qa.screenshot("legacy-contact-uncertain")
    }

    @Test fun upgradedClientKeepsUnresolvedLegacyCommand() {
        assumeTrue(qa.args.getString("contactUpgradeLive") == "true")
        val app = compose.activity.application as WorkPassApplication
        compose.activityRule.scenario.onActivity { app.languages.select(AppLanguage.CHINESE, it) }
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
        if (model.state.value.boot == null) {
            if (model.tenantLogin.state.value.selected == null) {
                tag("login-company-search").performTextReplacement(qa.arg("companySearch"))
                compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
                assertFalse(model.tenantLogin.state.value.searchFailed)
                tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
            }
            tag("login-employee-number").performTextReplacement(qa.arg("workerNumber"))
            tag("login-password").performTextReplacement(qa.arg("password")); tag("login-password").performImeAction()
            compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot != null || model.state.value.error != null) }
        }
        assertNull(model.state.value.error)
        qa.nav("profile"); tag("open-contact").performScrollTo().performClick()
        compose.waitUntil(90_000) { model.contactController.state.value?.let { !it.loading && (it.profile != null || it.error != null) } == true }
        val state = model.contactController.state.value!!
        assertNull(state.error)
        assertNotNull(state.pending)
        assertFalse(state.pending!!.data.containsKey("expectedPersonId"))
        assertEquals("61234567", state.profile!!.phone)
        assertFalse(state.items.any { it.status == "pending" })
        tag("contact-retry").performScrollTo().assertIsDisplayed()
        tag("contact-retry").performClick()
        compose.waitUntil(90_000) { model.contactController.state.value?.let { !it.loading && it.error != null } == true }
        assertEquals("uncertain", model.contactController.state.value!!.error)
        assertNotNull(model.contactController.state.value!!.pending)
        qa.screenshot("upgraded-contact-retained")
        tag("contact-refresh").performClick()
        compose.waitUntil(90_000) { model.contactController.state.value?.let { !it.loading && it.profile != null && it.error == null } == true }
        val discardText = compose.activity.getString(R.string.contact_discard)
        compose.onNodeWithText(discardText).performScrollTo().assertIsEnabled().performClick()
        compose.onAllNodesWithText(discardText).filter(hasClickAction()).onLast().performClick()
        compose.waitUntil(90_000) { model.contactController.state.value?.pending == null }
        tag("contact-edit").performScrollTo().performClick()
        tag("contact-field-phone").performScrollTo().performTextReplacement("81112222")
        tag("contact-reason").performScrollTo().performTextReplacement("Synthetic post-upgrade request")
        tag("contact-submit").performClick()
        compose.waitUntil(90_000) { model.contactController.state.value?.let { !it.loading && it.items.any { row -> row.status == "pending" } } == true }
        assertNull(model.contactController.state.value!!.error)
        assertEquals("61234567", model.contactController.state.value!!.profile!!.phone)
    }

    @Test fun oldRequestSurvivesLostResponse() {
        assumeTrue(qa.args.getString("contactLostResponseLive") == "true")
        val app = compose.activity.application as WorkPassApplication
        compose.activityRule.scenario.onActivity { app.languages.select(AppLanguage.CHINESE, it) }
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
        if (model.tenantLogin.state.value.selected != null) tag("login-change-company").performScrollTo().performClick()
        tag("login-company-search").performTextReplacement(qa.arg("companySearch"))
        compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
        assertFalse(model.tenantLogin.state.value.searchFailed)
        tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
        tag("login-employee-number").performTextReplacement(qa.arg("workerNumber"))
        tag("login-password").performTextReplacement(qa.arg("password")); tag("login-password").performImeAction()
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot != null || model.state.value.error != null) }
        assertNull(model.state.value.error)
        qa.nav("profile"); tag("open-contact").performScrollTo().performClick()
        compose.waitUntil(90_000) { model.contactController.state.value?.let { !it.loading && (it.profile != null || it.error != null) } == true }
        assertNull(model.contactController.state.value!!.error)
        tag("contact-edit").performScrollTo().performClick()
        tag("contact-field-phone").performScrollTo().performTextReplacement("82223333")
        tag("contact-reason").performScrollTo().performTextReplacement("Synthetic committed lost response")
        tag("contact-submit").assertIsEnabled().performClick()
        compose.waitUntil(90_000) { model.contactController.state.value?.let { !it.loading && it.error != null } == true }
        val state = model.contactController.state.value!!
        assertEquals("uncertain", state.error)
        assertNotNull(state.pending)
        assertFalse(state.pending!!.data.containsKey("expectedPersonId"))
    }

    @Test fun upgradedClientRecoversCommittedLegacyReceipt() {
        assumeTrue(qa.args.getString("contactReceiptUpgradeLive") == "true")
        val app = compose.activity.application as WorkPassApplication
        compose.activityRule.scenario.onActivity { app.languages.select(AppLanguage.CHINESE, it) }
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot != null || model.state.value.error != null) }
        assertNull(model.state.value.error)
        qa.nav("profile"); tag("open-contact").performScrollTo().performClick()
        compose.waitUntil(90_000) { model.contactController.state.value?.let { !it.loading && (it.profile != null || it.error != null) } == true }
        assertNull(model.contactController.state.value!!.error)
        assertNotNull(model.contactController.state.value!!.pending)
        assertFalse(model.contactController.state.value!!.pending!!.data.containsKey("expectedPersonId"))
        tag("contact-retry").performScrollTo().performClick()
        compose.waitUntil(90_000) { model.contactController.state.value?.let { !it.loading && (it.pending == null || it.error != null) } == true }
        val state = model.contactController.state.value!!
        assertNull(state.error); assertNull(state.pending)
        assertEquals("61234567", state.profile!!.phone)
        assertEquals(1, state.items.count { it.status == "pending" })
        qa.screenshot("legacy-receipt-recovered")
    }

    @Test fun rebindDuringSubmitDoesNotCreateARequest() {
        assumeTrue(qa.args.getString("contactRebindLive") == "true")
        val app = compose.activity.application as WorkPassApplication
        compose.activityRule.scenario.onActivity { app.languages.select(AppLanguage.CHINESE, it) }
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
        if (model.tenantLogin.state.value.selected != null) tag("login-change-company").performScrollTo().performClick()
        tag("login-company-search").performTextReplacement(qa.arg("companySearch"))
        compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
        assertFalse(model.tenantLogin.state.value.searchFailed)
        tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
        tag("login-employee-number").performTextReplacement(qa.arg("workerNumber"))
        tag("login-password").performTextReplacement(qa.arg("password")); tag("login-password").performImeAction()
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot != null || model.state.value.error != null) }
        assertNull(model.state.value.error)
        qa.nav("profile"); tag("open-contact").performScrollTo().performClick()
        compose.waitUntil(90_000) { model.contactController.state.value?.let { !it.loading && (it.profile != null || it.error != null) } == true }
        val initial = model.contactController.state.value!!
        assertNull(initial.error); assertEquals(initial.identity.personId, initial.profile!!.personId)
        tag("contact-edit").performScrollTo().performClick()
        tag("contact-field-phone").performScrollTo().performTextReplacement("83334444")
        tag("contact-reason").performScrollTo().performTextReplacement("Synthetic device rebind race")
        tag("contact-submit").assertIsEnabled().performClick()
        compose.waitUntil(90_000) { model.contactController.state.value?.let { !it.loading && it.error != null } == true }
        val after = model.contactController.state.value!!
        assertEquals("uncertain", after.error); assertNotNull(after.pending)
        assertEquals(initial.identity.personId, after.pending!!.data["expectedPersonId"]!!.toString().trim('"'))
        assertTrue(after.items.isEmpty())
        qa.screenshot("contact-rebind-rejected")
    }
}
