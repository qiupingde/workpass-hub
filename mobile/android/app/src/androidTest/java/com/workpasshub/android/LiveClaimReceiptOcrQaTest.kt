package com.workpasshub.android

import android.graphics.Rect
import android.view.MotionEvent
import android.view.InputDevice
import android.os.SystemClock
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.workpasshub.android.data.WorkPassApi
import com.workpasshub.android.ui.Destination
import com.workpasshub.android.ui.WorkPassViewModel
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class LiveClaimReceiptOcrQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model get() = compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] }
    private fun tag(value: String) = compose.onNodeWithTag(value)
    private fun text(id: Int) = compose.activity.getString(id)
    private fun scroll(id: Int) { tag("claims-screen").performScrollToNode(hasText(text(id))) }
    private fun detail() = runBlocking { WorkPassApi((compose.activity.application as WorkPassApplication).sessionStore, BuildConfig.DEFAULT_SERVER_URL, true).claims(qa.arg("companyId"), "detail", mapOf("id" to qa.arg("claimId"))).jsonObject }
    private fun pickFile(name: String) {
        val automation = InstrumentationRegistry.getInstrumentation().uiAutomation
        val deadline = System.currentTimeMillis() + 30_000
        var chosen = false
        while (System.currentTimeMillis() < deadline && !chosen) {
            val node = automation.rootInActiveWindow?.findAccessibilityNodeInfosByText(name)?.firstOrNull { it.text?.toString()?.contains(name, true) == true }
            if (node != null) {
                val bounds = Rect(); node.getBoundsInScreen(bounds)
                if (!bounds.isEmpty) {
                    val now = SystemClock.uptimeMillis()
                    val down = MotionEvent.obtain(now, now, MotionEvent.ACTION_DOWN, bounds.exactCenterX(), bounds.exactCenterY(), 0)
                    val up = MotionEvent.obtain(now, now + 80, MotionEvent.ACTION_UP, bounds.exactCenterX(), bounds.exactCenterY(), 0)
                    down.source = InputDevice.SOURCE_TOUCHSCREEN; up.source = InputDevice.SOURCE_TOUCHSCREEN
                    automation.injectInputEvent(down, true); automation.injectInputEvent(up, true); down.recycle(); up.recycle()
                    Thread.sleep(800)
                    chosen = automation.rootInActiveWindow?.packageName?.toString() == InstrumentationRegistry.getInstrumentation().targetContext.packageName
                }
            }
            if (!chosen) Thread.sleep(300)
        }
        assertTrue("Synthetic image not selected through Android system picker", chosen)
    }
    @Test fun attachedReceiptCanBeReadReviewedAndSubmittedToRealService() {
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
        if (model.tenantLogin.state.value.selected != null) tag("login-change-company").performScrollTo().performClick()
        tag("login-company-search").performTextReplacement("JOURNEY2026")
        compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
        assertFalse(model.tenantLogin.state.value.searchFailed)
        tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
        tag("login-employee-number").performTextReplacement(qa.arg("employeeNumber"))
        tag("login-password").performTextReplacement(qa.arg("password")); tag("login-password").performImeAction()
        compose.waitUntil(90_000) { !model.state.value.busy && !model.state.value.loading && (model.state.value.boot != null || model.state.value.error != null) }
        assertNull(model.state.value.error)
        assertEquals("draft", detail()["status"]!!.jsonPrimitive.content)
        val active = model; compose.runOnIdle { active.navigate(Destination.CLAIMS) }
        compose.waitUntil(90_000) { runCatching { tag("claims-screen").performScrollToNode(hasTestTag("claim-open-${qa.arg("claimId")}")); true }.getOrDefault(false) }
        tag("claim-open-${qa.arg("claimId")}").performClick()
        val linkedBefore = detail()["draft"]!!.jsonObject["receipts"]!!.jsonArray.single().jsonObject["attachmentIds"]!!.jsonArray
        if (linkedBefore.isEmpty()) {
            compose.waitUntil(90_000) { runCatching { scroll(R.string.claim_copy_16); true }.getOrDefault(false) }
            compose.onNodeWithText(text(R.string.claim_copy_16)).performClick(); pickFile("qa-ocr-synthetic.png")
            compose.waitUntil(90_000) { compose.onAllNodesWithText(text(R.string.claim_copy_46)).fetchSemanticsNodes().isNotEmpty() }
            scroll(R.string.claim_copy_46); compose.onNodeWithText(text(R.string.claim_copy_46)).performClick()
            compose.waitUntil(90_000) { compose.onAllNodesWithText(text(R.string.claim_edit_10)).fetchSemanticsNodes().isNotEmpty() }
            scroll(R.string.claim_copy_17); compose.onNodeWithText(text(R.string.claim_copy_17)).performClick()
            compose.waitUntil(90_000) { runCatching { detail()["draft"]!!.jsonObject["receipts"]!!.jsonArray.single().jsonObject["attachmentIds"]!!.jsonArray.isNotEmpty() }.getOrDefault(false) }
        }
        scroll(R.string.claim_edit_0); compose.onNodeWithText(text(R.string.claim_edit_0)).performClick()
        // Wait for the selected detail to finish recomposing after entering edit mode.
        // Repeatedly scrolling the whole detail while it is being composed can move
        // the editor out of the lazy list's active window before it appears.
        compose.waitUntil(90_000) { compose.onAllNodesWithText(text(R.string.claim_ocr_read)).fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithText(text(R.string.claim_ocr_read)).performScrollTo().performClick()
        val total = text(R.string.claim_ocr_total) + ": SGD 28.50"
        compose.waitUntil(120_000) { compose.onAllNodesWithText(total).fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithText(total).performScrollTo().performClick()
        val confirmation = text(R.string.claim_edit_6)
        compose.onNode(isToggleable() and hasAnySibling(hasText(confirmation))).performScrollTo().assertIsOff()
        scroll(R.string.claim_edit_1); compose.onNodeWithText(text(R.string.claim_edit_1)).performClick()
        compose.waitUntil(20_000) { compose.onAllNodesWithText(text(R.string.claim_edit_7)).fetchSemanticsNodes().isNotEmpty() }
        assertNotEquals(2850, detail()["draft"]!!.jsonObject["receipts"]!!.jsonArray.single().jsonObject["originalCents"]!!.jsonPrimitive.int)
        compose.onNode(isToggleable() and hasAnySibling(hasText(confirmation))).performScrollTo().performClick()
        scroll(R.string.claim_edit_1); compose.onNodeWithText(text(R.string.claim_edit_1)).performClick()
        compose.waitUntil(90_000) { runCatching { detail()["draft"]!!.jsonObject["receipts"]!!.jsonArray.single().jsonObject["originalCents"]!!.jsonPrimitive.int == 2850 }.getOrDefault(false) }
        val saved = detail()["draft"]!!.jsonObject["receipts"]!!.jsonArray.single().jsonObject
        assertEquals("manual", saved["entryMode"]!!.jsonPrimitive.content); assertTrue(saved["confirmedFields"]!!.jsonPrimitive.boolean)
        compose.waitUntil(90_000) { runCatching { scroll(R.string.claim_duplicate_1); true }.getOrDefault(false) }
        compose.onNode(hasText(text(R.string.claim_duplicate_1)) and hasSetTextAction()).performScrollTo().performTextReplacement("Verified synthetic receipt after OCR")
        scroll(R.string.claim_duplicate_2); compose.onNodeWithText(text(R.string.claim_duplicate_2)).performClick()
        compose.waitUntil(90_000) { runCatching { detail()["draft"]!!.jsonObject["duplicateAcknowledgment"]?.jsonPrimitive?.content == "Verified synthetic receipt after OCR" }.getOrDefault(false) }
        compose.waitUntil(90_000) { compose.onAllNodes(hasText(text(R.string.claim_copy_18)) and isEnabled()).fetchSemanticsNodes().isNotEmpty() }
        scroll(R.string.claim_copy_18); compose.onNodeWithText(text(R.string.claim_copy_18)).assertIsEnabled().performClick()
        compose.waitUntil(90_000) { runCatching { detail()["status"]!!.jsonPrimitive.content == "submitted" }.getOrDefault(false) }
    }
}
