package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.i18n.AppLanguage
import com.workpasshub.android.ui.WorkPassViewModel
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import org.junit.After
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.util.UUID

/** Isolated tenant; Android employee UI and independent HR API against the local service. */
@RunWith(AndroidJUnit4::class)
class LiveContactChangeQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val languages get() = (compose.activity.application as WorkPassApplication).languages
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private var previous: AppLanguage? = null
    private fun tag(value: String) = compose.onNodeWithTag(value)
    @After fun restore() { previous?.let { lang -> compose.activityRule.scenario.onActivity { languages.select(lang, it) } } }
    private fun login(number: String) {
        tag("login-employee-number").performTextReplacement(number)
        tag("login-password").performTextReplacement(qa.arg("password")); tag("login-password").performImeAction()
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot != null || model.state.value.error != null) }
        assertNull(model.state.value.error)
    }
    private fun openContact() {
        qa.nav("profile"); tag("open-contact").performScrollTo().performClick()
        compose.waitUntil(90_000) { model.contactController.state.value?.let { !it.loading && (it.profile != null || it.error != null) } == true }
        assertNull(model.contactController.state.value!!.error)
    }
    private fun openResult(requestId: String) {
        qa.inbox()
        compose.waitUntil(90_000) { !model.state.value.loading && model.state.value.inboxPage.items.any { it.kind == "profile" && it.sourceId == requestId } }
        val notice = model.state.value.inboxPage.items.single { it.kind == "profile" && it.sourceId == requestId }
        assertEquals("approved", notice.data["status"]!!.jsonPrimitive.content)
        assertTrue(notice.data.keys.none { it in setOf("phone", "address", "reason") })
        // The inbox is a LazyColumn: once enough notices accumulate, the row is not composed until scrolled to.
        compose.onNode(hasScrollToIndexAction()).performScrollToNode(hasTestTag("inbox-profile-${notice.id}"))
        tag("inbox-profile-${notice.id}").performClick()
        compose.waitUntil(90_000) { model.contactController.state.value?.let { !it.loading && (it.profile != null || it.error != null) } == true }
        assertNull(model.contactController.state.value!!.error)
        assertEquals(requestId, model.contactController.state.value!!.focusedId)
        assertEquals(requestId, model.contactController.state.value!!.items.single().id)
    }
    @Test fun employeeChangeRequiresIndependentApproval() {
        previous = languages.currentState().selected
        compose.activityRule.scenario.onActivity { languages.select(AppLanguage.CHINESE, it) }
        compose.waitUntil(20_000) { languages.currentState().effective == AppLanguage.CHINESE }
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
        if (model.tenantLogin.state.value.selected != null) tag("login-change-company").performScrollTo().performClick()
        tag("login-company-search").performTextReplacement("JOURNEY2026")
        compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
        assertFalse(model.tenantLogin.state.value.searchFailed)
        tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
        login(qa.arg("workerNumber")); openContact()
        val before = model.contactController.state.value!!.profile!!.phone
        assertNotEquals("81234567", before)
        tag("contact-edit").performScrollTo().performClick()
        tag("contact-field-phone").performScrollTo().performTextReplacement("81234567")
        tag("contact-reason").performScrollTo().performTextReplacement("Synthetic contact update")
        tag("contact-submit").assertIsEnabled().performClick()
        compose.waitUntil(90_000) { model.contactController.state.value?.let { !it.loading && it.items.any { row -> row.status == "pending" } } == true }
        val pending = model.contactController.state.value!!
        assertNull(pending.error); assertNull(pending.pending); assertEquals(before, pending.profile!!.phone)
        val id = pending.items.single { it.status == "pending" }.id
        qa.screenshot("contact-pending")
        compose.runOnIdle { model.contactController.clear(); model.signOut() }
        compose.waitUntil(90_000) { compose.onAllNodesWithTag("login-employee-number").fetchSemanticsNodes().isNotEmpty() }
        login(qa.arg("hrNumber"))
        runBlocking {
            val api = qa.api(); val company = qa.arg("companyId")
            val rows = api.request("api/hr/profile-change", query = mapOf("companyId" to company, "scope" to "pending")).jsonObject["items"]!!.jsonArray
            val row = rows.single { it.jsonObject["id"]!!.jsonPrimitive.content == id }.jsonObject
            val data = buildJsonObject { put("id", id); put("version", row["version"]!!.jsonPrimitive.int); put("decision", "approve"); put("reason", "Synthetic independent HR approval"); put("idempotencyKey", UUID.randomUUID().toString()); put("snapshotFingerprint", row["snapshotFingerprint"]!!.jsonPrimitive.content) }
            api.contactChangeCommand(company, "review", data)
        }
        compose.runOnIdle { model.signOut() }
        compose.waitUntil(90_000) { compose.onAllNodesWithTag("login-employee-number").fetchSemanticsNodes().isNotEmpty() }
        login(qa.arg("workerNumber")); openResult(id)
        val approved = model.contactController.state.value!!
        assertEquals("81234567", approved.profile!!.phone)
        assertEquals("approved", approved.items.single { it.id == id }.status)
        qa.screenshot("contact-approved")
        tag("contact-show-all").performScrollTo().performClick()
        compose.waitUntil(90_000) { model.contactController.state.value?.let { !it.loading && it.focusedId == null && it.profile != null } == true }
        tag("contact-edit").performScrollTo().performClick()
        tag("contact-field-phone").performScrollTo().performTextReplacement("81234568")
        tag("contact-reason").performScrollTo().performTextReplacement("Synthetic withdrawal")
        tag("contact-submit").performClick()
        compose.waitUntil(90_000) { model.contactController.state.value?.let { !it.loading && it.items.any { row -> row.status == "pending" } } == true }
        val withdrawnId = model.contactController.state.value!!.items.single { it.status == "pending" }.id
        tag("contact-cancel").performScrollTo().performClick()
        tag("contact-cancel-reason").performTextReplacement("Synthetic cancellation")
        tag("contact-cancel-confirm").performClick()
        compose.waitUntil(90_000) { model.contactController.state.value?.let { !it.loading && it.items.any { row -> row.id == withdrawnId && row.status == "cancelled" } } == true }
        assertEquals("81234567", model.contactController.state.value!!.profile!!.phone)
        qa.screenshot("contact-cancelled")
        tag("contact-edit").performScrollTo().performClick()
        tag("contact-field-phone").performScrollTo().performTextReplacement("")
        tag("contact-reason").performScrollTo().performTextReplacement("Synthetic removal")
        tag("contact-submit").assertIsEnabled().performClick()
        compose.waitUntil(90_000) { model.contactController.state.value?.let { !it.loading && it.items.any { row -> row.status == "pending" } } == true }
        val clearState = model.contactController.state.value!!
        val clearId = clearState.items.single { it.status == "pending" }.id
        assertEquals("81234567", clearState.profile!!.phone)
        // Scope to this request: earlier runs leave decided clear requests in the history list.
        compose.onNode(hasText(compose.activity.getString(R.string.contact_will_clear)) and hasAnyAncestor(hasTestTag("contact-request-$clearId"))).performScrollTo().assertIsDisplayed()
        qa.screenshot("contact-clear-pending")
        compose.runOnIdle { model.contactController.clear(); model.signOut() }
        compose.waitUntil(90_000) { compose.onAllNodesWithTag("login-employee-number").fetchSemanticsNodes().isNotEmpty() }
        login(qa.arg("hrNumber"))
        runBlocking {
            val api = qa.api(); val company = qa.arg("companyId")
            val rows = api.request("api/hr/profile-change", query = mapOf("companyId" to company, "scope" to "pending")).jsonObject["items"]!!.jsonArray
            val row = rows.single { it.jsonObject["id"]!!.jsonPrimitive.content == clearId }.jsonObject
            val data = buildJsonObject { put("id", clearId); put("version", row["version"]!!.jsonPrimitive.int); put("decision", "approve"); put("reason", "Synthetic removal approval"); put("idempotencyKey", UUID.randomUUID().toString()); put("snapshotFingerprint", row["snapshotFingerprint"]!!.jsonPrimitive.content) }
            api.contactChangeCommand(company, "review", data)
        }
        compose.runOnIdle { model.signOut() }
        compose.waitUntil(90_000) { compose.onAllNodesWithTag("login-employee-number").fetchSemanticsNodes().isNotEmpty() }
        login(qa.arg("workerNumber")); openResult(clearId)
        assertEquals("", model.contactController.state.value!!.profile!!.phone)
        assertEquals("approved", model.contactController.state.value!!.items.single { it.id == clearId }.status)
        qa.screenshot("contact-clear-approved")
    }
}
