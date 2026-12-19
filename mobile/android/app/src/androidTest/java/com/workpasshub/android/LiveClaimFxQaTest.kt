package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.data.ApiException
import com.workpasshub.android.data.WorkPassApi
import com.workpasshub.android.ui.Destination
import com.workpasshub.android.ui.WorkPassViewModel
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Real local service with synthetic users and data, no actual currency conversion service. */
@RunWith(AndroidJUnit4::class)
class LiveClaimFxQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model get() = compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] }
    private fun tag(name: String) = compose.onNodeWithTag(name)
    private fun text(id: Int) = compose.activity.getString(id)
    private fun api() = WorkPassApi((compose.activity.application as WorkPassApplication).sessionStore, BuildConfig.DEFAULT_SERVER_URL, true)
    private fun login(company: String, number: String) {
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
        if (model.tenantLogin.state.value.selected != null) tag("login-change-company").performScrollTo().performClick()
        tag("login-company-search").performTextReplacement("JOURNEY2026")
        compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
        assertFalse(model.tenantLogin.state.value.searchFailed)
        tag("login-company-$company").performScrollTo().performClick()
        tag("login-employee-number").performTextReplacement(number)
        tag("login-password").performTextReplacement(qa.arg("password"))
        tag("login-password").performImeAction()
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot != null || model.state.value.error != null) }
        assertNull(model.state.value.error); assertNotNull(model.state.value.boot)
    }
    private fun scrollTag(name: String) { tag("claims-screen").performScrollToNode(hasTestTag(name)) }
    private fun fill(name: String, value: String) { scrollTag(name); tag(name).performScrollTo().performTextReplacement(value) }
    private fun detail(id: String) = runBlocking { api().claims(qa.arg("companyA"), "detail", mapOf("id" to id)).jsonObject }

    @Test fun employeeSubmitsForeignReceiptForIndependentReview() {
        login(qa.arg("companyA"), qa.arg("workerNumber"))
        val active = model
        compose.runOnIdle { active.navigate(Destination.CLAIMS) }
        compose.waitUntil(90_000) { runCatching { scrollTag("claim-category-fx"); true }.getOrDefault(false) }
        tag("claim-category-fx").performClick()
        compose.waitUntil(90_000) { runCatching { scrollTag("claim-create"); tag("claim-create").assertIsEnabled(); true }.getOrDefault(false) }
        val before = runBlocking { api().claims(qa.arg("companyA"), "own").jsonArray.map { it.jsonObject["id"]!!.jsonPrimitive.content }.toSet() }
        fill("claim-new-merchant", "Synthetic FX merchant")
        fill("claim-new-number", "FX-ANDROID-QA")
        fill("claim-fx-currency", "JPY")
        fill("claim-fx-source", "100")
        fill("claim-fx-target", "0.90")
        fill("claim-fx-reference", "Synthetic rate reference")
        fill("claim-new-amount", "1500")
        fill("claim-new-purpose", "Synthetic foreign travel")
        scrollTag("claim-new-confirm"); tag("claim-new-confirm").performScrollTo().performClick()
        scrollTag("claim-create"); tag("claim-create").performScrollTo().performClick()
        tag("claims-screen").performScrollToIndex(0)
        compose.waitUntil(10_000) { compose.onAllNodesWithText(text(R.string.claim_fx_entry_invalid)).fetchSemanticsNodes().isNotEmpty() }
        assertEquals(before, runBlocking { api().claims(qa.arg("companyA"), "own").jsonArray.map { it.jsonObject["id"]!!.jsonPrimitive.content }.toSet() })
        scrollTag("claim-fx-confirm"); tag("claim-fx-confirm").performScrollTo().performClick()
        scrollTag("claim-new-confirm"); tag("claim-new-confirm").performScrollTo().performClick()
        scrollTag("claim-create"); tag("claim-create").performScrollTo().performClick()
        var claimId = ""
        compose.waitUntil(90_000) { runCatching { val found = runBlocking { api().claims(qa.arg("companyA"), "own").jsonArray.map { it.jsonObject }.firstOrNull { it["id"]!!.jsonPrimitive.content !in before && it["amountCents"]?.jsonPrimitive?.intOrNull == 1350 } }; if (found != null) claimId = found["id"]!!.jsonPrimitive.content; claimId.isNotEmpty() }.getOrDefault(false) }
        val created = detail(claimId)
        val receipt = created["draft"]!!.jsonObject["receipts"]!!.jsonArray.single().jsonObject
        assertEquals("JPY", receipt["originalCurrency"]!!.jsonPrimitive.content)
        assertEquals(1500, receipt["originalCents"]!!.jsonPrimitive.int)
        assertEquals(90, receipt["fx"]!!.jsonObject["numerator"]!!.jsonPrimitive.int)
        assertEquals(100, receipt["fx"]!!.jsonObject["denominator"]!!.jsonPrimitive.int)
        assertEquals("Synthetic rate reference", receipt["fx"]!!.jsonObject["reference"]!!.jsonPrimitive.content)
        compose.waitUntil(90_000) { runCatching { tag("claims-screen").performScrollToNode(hasText(text(R.string.claim_copy_18))); compose.onNodeWithText(text(R.string.claim_copy_18)).assertIsEnabled(); true }.getOrDefault(false) }
        compose.onNodeWithText(text(R.string.claim_copy_18)).performClick()
        compose.waitUntil(90_000) { runCatching { detail(claimId)["status"]!!.jsonPrimitive.content == "submitted" }.getOrDefault(false) }
        val selfReview = runCatching { runBlocking { api().claims(qa.arg("companyA"), "review") } }.exceptionOrNull()
        assertTrue(selfReview is ApiException && selfReview.status in listOf(403, 404))
        val foreign = runCatching { runBlocking { api().claims(qa.arg("companyB"), "detail", mapOf("id" to claimId)) } }.exceptionOrNull()
        assertTrue(foreign is ApiException && foreign.status in listOf(403, 404))
        compose.runOnIdle { active.signOut() }
        compose.waitUntil(90_000) { !model.state.value.busy && !model.state.value.loading && model.state.value.boot == null }
        login(qa.arg("companyA"), qa.arg("supervisorNumber"))
        compose.runOnIdle { active.navigate(Destination.CLAIMS) }
        compose.waitUntil(90_000) { compose.onAllNodesWithText(text(R.string.claim_copy_6)).fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithText(text(R.string.claim_copy_6)).performClick()
        compose.waitUntil(90_000) { runCatching { scrollTag("claim-open-$claimId"); true }.getOrDefault(false) }
        tag("claim-open-$claimId").performClick()
        compose.waitUntil(90_000) { runCatching { tag("claims-screen").performScrollToNode(hasText("Synthetic rate reference", substring = true)); true }.getOrDefault(false) }
        tag("claims-screen").performScrollToNode(hasText(text(R.string.claim_copy_21)))
        compose.onNode(hasText(text(R.string.claim_copy_21)) and hasSetTextAction()).performScrollTo().performTextReplacement("Synthetic independent review")
        compose.onNodeWithText(text(R.string.claim_copy_19)).performScrollTo().performClick()
        compose.waitUntil(90_000) { runCatching { detail(claimId)["status"]!!.jsonPrimitive.content == "approved" }.getOrDefault(false) }
        assertEquals(1350, detail(claimId)["amountCents"]!!.jsonPrimitive.int)
    }
}
