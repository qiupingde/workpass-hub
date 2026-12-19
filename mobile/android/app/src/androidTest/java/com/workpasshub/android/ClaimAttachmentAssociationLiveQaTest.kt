package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.workpasshub.android.ui.WorkPassViewModel
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Isolated synthetic service; verifies actual screen labels, not payments or real data. */
@RunWith(AndroidJUnit4::class)
class ClaimAttachmentAssociationLiveQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val args by lazy { InstrumentationRegistry.getArguments() }
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private fun arg(name: String) = requireNotNull(args.getString(name))
    private fun tag(name: String) = compose.onNodeWithTag(name)
    private fun text(id: Int) = qa.text(id)
    private fun scrollTo(s: String) { compose.onNode(hasScrollToIndexAction()).performScrollToNode(hasText(s, substring = true)) }
    private fun login(number: String) {
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
        if (model.state.value.boot != null) qa.logout()
        runBlocking { qa.api().searchLoginCompanies(arg("companyCode")) }
        if (model.tenantLogin.state.value.selected != null) tag("login-change-company").performScrollTo().performClick()
        tag("login-company-search").performTextReplacement(arg("companyCode"))
        compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
        assertFalse(model.tenantLogin.state.value.searchFailed)
        tag("login-company-${arg("companyId")}").performScrollTo().performClick()
        tag("login-employee-number").performTextReplacement(number)
        tag("login-password").performTextReplacement(arg("password")); tag("login-password").performImeAction()
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && model.state.value.boot != null }
    }
    private fun showClaim(review: Boolean): String {
        scrollTo(text(R.string.claim_copy_0)); compose.onNodeWithText(text(R.string.claim_copy_0)).performClick()
        val tab = if (review) R.string.claim_copy_6 else R.string.claim_copy_5
        compose.waitUntil(90_000) { compose.onAllNodesWithText(text(tab)).fetchSemanticsNodes().isNotEmpty() }
        if (review) { scrollTo(text(tab)); compose.onNodeWithText(text(tab)).performClick() }
        val id=arg("requestId")
        compose.waitUntil(90_000) { runCatching { runBlocking { qa.api().claims(arg("companyId"), if (review) "review" else "own").jsonArray.any { it.jsonObject["id"]?.jsonPrimitive?.content == id } } }.getOrDefault(false) }
        compose.waitUntil(90_000) { runCatching {
            compose.onNode(hasScrollToIndexAction()).performScrollToNode(hasTestTag("claim-open-$id")); true
        }.getOrDefault(false) }
        tag("claim-open-$id").performScrollTo().performClick()
        compose.waitUntil(90_000) { compose.onAllNodesWithText("Android fixture merchant 1", substring=true).fetchSemanticsNodes().isNotEmpty() }
        val detail=runBlocking { qa.api().claims(arg("companyId"),"detail",mapOf("id" to id)).jsonObject }
        val receipts=detail["draft"]!!.jsonObject["receipts"]!!.jsonArray
        assertEquals(listOf(2,2), receipts.map { it.jsonObject["attachmentIds"]!!.jsonArray.size })
        for (index in 1..2) {
            val label=compose.activity.getString(R.string.claim_edit_4,index)
            scrollTo(label)
            compose.waitUntil(90_000) { compose.onAllNodesWithText(label).fetchSemanticsNodes().size == 2 }
        }
        qa.screenshot(if (review) "claim-attachment-labels-supervisor" else "claim-attachment-labels-worker")
        return detail["status"]!!.jsonPrimitive.content
    }
    @Test fun workerAndIndependentSupervisorSeeServerAssociations() {
        login(arg("employeeNumber")); assertEquals("submitted", showClaim(false))
        qa.logout(); login(arg("supervisorNumber")); assertEquals("submitted", showClaim(true))
        val reason = text(R.string.claim_copy_21)
        scrollTo(reason)
        compose.onAllNodes(hasText(reason) and hasSetTextAction()).onLast().performScrollTo().performTextReplacement("Synthetic review approved")
        scrollTo(text(R.string.claim_copy_19)); compose.onNodeWithText(text(R.string.claim_copy_19)).performClick()
        compose.waitUntil(90_000) { runCatching { runBlocking {
            qa.api().claims(arg("companyId"), "detail", mapOf("id" to arg("requestId"))).jsonObject["status"]!!.jsonPrimitive.content == "approved"
        } }.getOrDefault(false) }
        qa.logout(); login(arg("employeeNumber")); assertEquals("approved", showClaim(false))
    }
}
