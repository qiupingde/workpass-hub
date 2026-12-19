package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.workpasshub.android.ui.Destination
import com.workpasshub.android.ui.WorkPassViewModel
import com.workpasshub.android.ui.payroll.PayrollDateDisplay
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Requires an isolated server and synthetic test account supplied explicitly. */
@RunWith(AndroidJUnit4::class)
class LiveClaimDraftWithdrawalQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model get() = compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] }
    private fun tag(value: String) = compose.onNodeWithTag(value)
    private fun mark(value: String) = InstrumentationRegistry.getInstrumentation().sendStatus(0, android.os.Bundle().apply { putString("stream", "\nQA step: $value\n") })
    private fun find(value: String) = compose.waitUntil(90_000) {
        runCatching { tag("claims-screen").performScrollToNode(hasTestTag(value)); true }.getOrDefault(false)
    }
    @Test fun employeeWithdrawsDraftThroughActualService() {
        require(InstrumentationRegistry.getArguments().getString("withdrawLive") == "true")
        val active = model
        compose.waitUntil(90_000) { !active.state.value.loading && !active.state.value.busy }
        assertNull("Use an isolated emulator without a signed-in account", active.state.value.boot)
        if (active.tenantLogin.state.value.selected != null) tag("login-change-company").performScrollTo().performClick()
        tag("login-company-search").performTextReplacement(qa.arg("companyCode"))
        compose.waitUntil(90_000) { active.tenantLogin.state.value.searched || active.tenantLogin.state.value.searchFailed }
        assertFalse(active.tenantLogin.state.value.searchFailed)
        tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
        tag("login-employee-number").performTextReplacement(qa.arg("employeeNumber"))
        tag("login-password").performTextReplacement(qa.arg("password")); tag("login-password").performImeAction()
        compose.waitUntil(90_000) { !active.state.value.loading && !active.state.value.busy && active.state.value.boot != null }
        assertEquals(qa.arg("companyId"), active.state.value.boot?.company?.id)
        try {
            val attachment = InstrumentationRegistry.getArguments().getString("attachmentId")
            val expectedBytes = "%PDF-1.7\nSynthetic retained receipt\n%%EOF".toByteArray()
            if (attachment != null) assertArrayEquals(expectedBytes, runBlocking { qa.api().claimReceiptFile(qa.arg("companyId"), qa.arg("claimId"), attachment) })
            compose.runOnIdle { active.navigate(Destination.CLAIMS) }
            find("claim-open-${qa.arg("claimId")}")
            tag("claim-open-${qa.arg("claimId")}").performClick()
            mark("opened")
            find("claim-receipt-summary-1")
            val sourceDate = runBlocking { qa.api().claims(qa.arg("companyId"), "detail", mapOf("id" to qa.arg("claimId"))).jsonObject["draft"]!!.jsonObject["receipts"]!!.jsonArray[0].jsonObject["occurredOn"]!!.jsonPrimitive.content }
            val displayedDate = requireNotNull(PayrollDateDisplay.date(sourceDate))
            val summary = hasAnyAncestor(hasTestTag("claim-receipt-summary-1"))
            compose.onNode(summary and hasText("Synthetic vendor")).assertIsDisplayed()
            compose.onNode(summary and hasText("12.67", substring = true)).assertIsDisplayed()
            compose.onNode(summary and hasText(displayedDate, substring = true)).assertIsDisplayed()
            if (attachment != null) {
                find("claim-file-description-$attachment")
                tag("claim-file-description-$attachment").assertWidthIsAtLeast(200.dp)
            }
            qa.screenshot("claim-receipt-summary-live")
            if (attachment != null) {
                find("claim-select-attachment-$attachment"); tag("claim-select-attachment-$attachment").performClick()
                mark("selected")
                find("claim-clear-linked-selection"); tag("claim-discard-unlinked").assertDoesNotExist()
                tag("claim-clear-linked-selection").performClick()
                mark("selection cleared")
                find("claim-select-attachment-$attachment"); tag("claim-select-attachment-$attachment").performClick()
                find("claim-unlink-file"); tag("claim-unlink-file").performClick(); tag("claim-confirm-unlink").performClick()
                mark("unlink confirmed")
                compose.waitUntil(90_000) { runCatching { runBlocking {
                    qa.api().claims(qa.arg("companyId"), "detail", mapOf("id" to qa.arg("claimId"))).jsonObject["draft"]!!.jsonObject["receipts"]!!.jsonArray[0].jsonObject["attachmentIds"]!!.jsonArray.isEmpty()
                } }.getOrDefault(false) }
                find("claim-discard-unlinked")
                mark("unlinked visible")
                compose.waitUntil(90_000) { compose.onAllNodes(hasText(qa.text(R.string.claim_copy_17)) and isEnabled()).fetchSemanticsNodes().isNotEmpty() }
                compose.onNodeWithText(qa.text(R.string.claim_copy_17)).performScrollTo().performClick()
                compose.waitUntil(90_000) { runCatching { runBlocking {
                    qa.api().claims(qa.arg("companyId"), "detail", mapOf("id" to qa.arg("claimId"))).jsonObject["draft"]!!.jsonObject["receipts"]!!.jsonArray[0].jsonObject["attachmentIds"]!!.jsonArray.any { it.jsonPrimitive.content == attachment }
                } }.getOrDefault(false) }
            }
            find("claim-withdraw-draft")
            tag("claim-withdraw-draft").assertIsNotEnabled()
            find("claim-withdraw-draft-reason")
            tag("claim-withdraw-draft-reason").performTextInput("Synthetic account changed")
            val pending = InstrumentationRegistry.getArguments().getString("pendingUploadId")
            if (pending != null) {
                find("claim-withdraw-draft"); tag("claim-withdraw-draft").assertIsNotEnabled()
                find("claim-discard-upload-$pending"); tag("claim-discard-upload-$pending").performClick()
                tag("claim-confirm-discard-upload").performClick()
                compose.waitUntil(90_000) { runCatching { runBlocking { qa.api().unlinkedClaimUploads(qa.arg("companyId"), qa.arg("claimId")).isEmpty() } }.getOrDefault(false) }
                compose.waitUntil(90_000) { !active.state.value.claimLocked }
                compose.waitUntil(90_000) { compose.onAllNodes(hasTestTag("claim-withdraw-draft") and isEnabled()).fetchSemanticsNodes().isNotEmpty() }
            }
            find("claim-withdraw-draft"); tag("claim-withdraw-draft").assertIsEnabled().performClick()
            tag("claim-confirm-withdraw-draft").performClick()
            compose.waitUntil(90_000) { runCatching {
                runBlocking { qa.api().claims(qa.arg("companyId"), "detail", mapOf("id" to qa.arg("claimId"))).jsonObject["status"]?.jsonPrimitive?.content == "withdrawn" }
            }.getOrDefault(false) }
            if (attachment != null) assertArrayEquals(expectedBytes, runBlocking { qa.api().claimReceiptFile(qa.arg("companyId"), qa.arg("claimId"), attachment) })
        } finally {
            compose.runOnIdle { active.signOut() }
            compose.waitUntil(90_000) { !active.state.value.busy && active.state.value.boot == null }
        }
    }
}
