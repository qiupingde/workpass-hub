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
import java.security.MessageDigest
import java.util.UUID

@RunWith(AndroidJUnit4::class)
class LiveClaimOcrApprovalQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model get() = compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] }
    private fun tag(value: String) = compose.onNodeWithTag(value)
    private fun idle() = compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
    private fun api(): WorkPassApi { val app = compose.activity.application as WorkPassApplication; return WorkPassApi(app.sessionStore, BuildConfig.DEFAULT_SERVER_URL, true) }
    private fun login(number: String, selectCompany: Boolean = false) {
        idle()
        if (selectCompany) {
            if (model.tenantLogin.state.value.selected != null) tag("login-change-company").performScrollTo().performClick()
            tag("login-company-search").performTextReplacement("JOURNEY2026")
            compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
            assertFalse(model.tenantLogin.state.value.searchFailed)
            tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
        }
        tag("login-employee-number").performTextReplacement(number)
        tag("login-password").performTextReplacement(qa.arg("password")); tag("login-password").performImeAction()
        compose.waitUntil(90_000) { !model.state.value.busy && !model.state.value.loading && (model.state.value.boot != null || model.state.value.error != null) }
        assertNull(model.state.value.error)
    }
    private fun switch(number: String) { val active=model; compose.runOnIdle { active.signOut() }; idle(); login(number) }
    private fun detail() = runBlocking { api().claims(qa.arg("companyId"), "detail", mapOf("id" to qa.arg("claimId"))).jsonObject }
    private fun denied(block: suspend () -> Any?) {
        val error = runCatching { runBlocking { block() } }.exceptionOrNull()
        assertTrue("Expected 403 or 404 denial", error is ApiException && error.status in listOf(403, 404))
    }
    @Test fun ocrAssistedClaimRequiresIndependentSupervisorAndProtectsTenant() {
        login(qa.arg("employeeNumber"), true)
        assertEquals("employee", model.state.value.boot!!.membership!!.role)
        val submitted = detail(); assertEquals("submitted", submitted["status"]!!.jsonPrimitive.content)
        val receipt = submitted["draft"]!!.jsonObject["receipts"]!!.jsonArray.single().jsonObject
        assertEquals("manual", receipt["entryMode"]!!.jsonPrimitive.content)
        assertEquals(2850, receipt["originalCents"]!!.jsonPrimitive.int)
        assertEquals(qa.arg("attachmentId"), receipt["attachmentIds"]!!.jsonArray.single().jsonPrimitive.content)
        denied { api().claims(qa.arg("companyId"), "review") }
        denied { api().claimCommand(qa.arg("companyId"), "decide", buildJsonObject {
            put("id",qa.arg("claimId"));put("version",submitted["version"]!!.jsonPrimitive.int);put("decision","approve");put("reason","Synthetic self approval");put("operationKey",UUID.randomUUID().toString())
        }) }
        denied { api().claims(qa.arg("foreignCompanyId"), "detail", mapOf("id" to qa.arg("claimId"))) }
        denied { api().claimReceiptFile(qa.arg("foreignCompanyId"), qa.arg("claimId"), qa.arg("attachmentId")) }
        assertEquals("submitted", detail()["status"]!!.jsonPrimitive.content)
        switch(qa.arg("otherNumber")); assertEquals("employee", model.state.value.boot!!.membership!!.role)
        denied { api().claims(qa.arg("companyId"), "detail", mapOf("id" to qa.arg("claimId"))) }
        denied { api().claimReceiptFile(qa.arg("companyId"), qa.arg("claimId"), qa.arg("attachmentId")) }
        switch(qa.arg("supervisorNumber")); assertEquals("foreman", model.state.value.boot!!.membership!!.role)
        val review = runBlocking { api().claims(qa.arg("companyId"), "review").jsonArray }
        assertTrue(review.any { it.jsonObject["id"]?.jsonPrimitive?.content == qa.arg("claimId") })
        assertEquals("submitted", detail()["status"]!!.jsonPrimitive.content)
        val actual = runBlocking { api().claimReceiptFile(qa.arg("companyId"), qa.arg("claimId"), qa.arg("attachmentId")) }
        val expected = androidx.test.platform.app.InstrumentationRegistry.getInstrumentation().context.assets.open("synthetic-receipt.png").use { it.readBytes() }
        assertArrayEquals(MessageDigest.getInstance("SHA-256").digest(expected), MessageDigest.getInstance("SHA-256").digest(actual))
        val active = model; compose.runOnIdle { active.navigate(Destination.CLAIMS) }
        val reviewText = compose.activity.getString(R.string.claim_copy_6)
        compose.waitUntil(90_000) { compose.onAllNodesWithText(reviewText).fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithText(reviewText).performScrollTo().performClick()
        compose.waitUntil(90_000) { runCatching { tag("claims-screen").performScrollToNode(hasTestTag("claim-open-${qa.arg("claimId")}")); true }.getOrDefault(false) }
        tag("claim-open-${qa.arg("claimId")}").performClick()
        val reason = compose.activity.getString(R.string.claim_copy_21)
        compose.waitUntil(90_000) { compose.onAllNodes(hasText(reason) and hasSetTextAction()).fetchSemanticsNodes().isNotEmpty() }
        compose.onNode(hasText(reason) and hasSetTextAction()).performScrollTo().performTextReplacement("Synthetic independent review")
        compose.onNodeWithText(compose.activity.getString(R.string.claim_copy_19)).performScrollTo().performClick()
        compose.waitUntil(90_000) { runCatching { detail()["status"]!!.jsonPrimitive.content == "approved" }.getOrDefault(false) }
        assertEquals("approved", detail()["status"]!!.jsonPrimitive.content)
    }
}
