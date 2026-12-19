package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import android.view.accessibility.AccessibilityNodeInfo
import android.graphics.Bitmap
import android.os.Build
import java.io.File
import com.workpasshub.android.ui.WorkPassViewModel
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Native UI against an explicitly supplied, isolated local tenant and account. */
@RunWith(AndroidJUnit4::class)
class LiveCurrentJourneyQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private val args by lazy { InstrumentationRegistry.getArguments() }
    private fun arg(name: String) = requireNotNull(args.getString(name)) { "Missing test argument $name" }
    private fun tag(value: String) = compose.onNodeWithTag(value)
    private fun pickerClickText(text: String): Boolean {
        val root = InstrumentationRegistry.getInstrumentation().uiAutomation.rootInActiveWindow ?: return false
        // The Android picker also has a separate "preview" icon whose content
        // description contains the file name. Click its text label's row, not
        // the preview action, which opens an unrelated photo viewer.
        // Android 8's picker may expose an ellipsized text label to accessibility.
        // This fixture uses a unique prefix on its dedicated emulator.
        val query = if (Build.VERSION.SDK_INT <= 28) text.take(12) else text
        val nodes = root.findAccessibilityNodeInfosByText(query).filter {
            it.text?.toString()?.contains(query, ignoreCase = true) == true ||
                (Build.VERSION.SDK_INT <= 28 && it.contentDescription?.toString()?.contains(query, ignoreCase = true) == true)
        }
        for (node in nodes) {
            if (Build.VERSION.SDK_INT > 28) {
                var target: AccessibilityNodeInfo? = node
                while (target != null) {
                    if (target.isClickable && target.performAction(AccessibilityNodeInfo.ACTION_CLICK)) return true
                    target = target.parent
                }
            }
            // Android 8 DocumentsUI exposes the file label but no clickable
            // ancestor. Tap the actual accessibility bounds of that label.
            if (Build.VERSION.SDK_INT <= 28) {
                val bounds = android.graphics.Rect()
                node.getBoundsInScreen(bounds)
                if (!bounds.isEmpty) {
                    val automation = InstrumentationRegistry.getInstrumentation().uiAutomation
                    val now = android.os.SystemClock.uptimeMillis()
                    val down = android.view.MotionEvent.obtain(now, now, android.view.MotionEvent.ACTION_DOWN, bounds.exactCenterX(), bounds.exactCenterY(), 0)
                    val up = android.view.MotionEvent.obtain(now, now + 80, android.view.MotionEvent.ACTION_UP, bounds.exactCenterX(), bounds.exactCenterY(), 0)
                    down.source = android.view.InputDevice.SOURCE_TOUCHSCREEN
                    up.source = android.view.InputDevice.SOURCE_TOUCHSCREEN
                    val sent = automation.injectInputEvent(down, true) && automation.injectInputEvent(up, true)
                    down.recycle()
                    up.recycle()
                    if (sent) {
                        Thread.sleep(800)
                        if (automation.rootInActiveWindow?.packageName != "com.android.documentsui") return true
                    }
                }
            }
        }
        return false
    }
    private fun rawShot(name: String) {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        instrumentation.uiAutomation.takeScreenshot()?.let { bitmap ->
            File(instrumentation.targetContext.getExternalFilesDir(null), "qa-$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
            bitmap.recycle()
        }
    }
    private fun waitReady() {
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot != null || model.state.value.error != null) }
        assertNull("Operation failed", model.state.value.error)
        compose.waitForIdle()
    }
    private fun login() {
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
        if (model.state.value.boot != null) qa.logout()
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
        val discovered = try { runBlocking { qa.api().searchLoginCompanies(arg("companyCode")) } }
        catch (error: Exception) { throw AssertionError("Company discovery network failed: ${error.javaClass.simpleName}: ${error.message}") }
        assertTrue("Real local company discovery omitted the fixture", discovered.items.any { it.id == arg("companyId") })
        if (model.tenantLogin.state.value.selected != null) tag("login-change-company").performScrollTo().performClick()
        tag("login-company-search").performTextReplacement(arg("companyCode"))
        compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
        assertFalse(model.tenantLogin.state.value.searchFailed)
        tag("login-company-${arg("companyId")}").performScrollTo().performClick()
        try {
            tag("login-employee-number").performTextReplacement(arg("employeeNumber"))
            tag("login-password").performTextReplacement(arg("password"))
            tag("login-password").performImeAction()
        } catch (_: Throwable) { throw AssertionError("Synthetic login input failed; details omitted") }
        waitReady()
        assertEquals(arg("companyId"), model.state.value.boot?.company?.id)
    }

    @Test fun exactNotificationAndSickEvidenceOnRealLocalService() {
        login()
        val original = runBlocking { qa.api().inbox(arg("companyId")).items }
        val notice = original.first { it.kind == "leave" && it.data["status"]?.jsonPrimitive?.contentOrNull in setOf("approved", "rejected", "cancelled") }
        qa.inbox()
        compose.onNode(hasText(qa.text(R.string.leave_open)) and hasAnyAncestor(hasTestTag("inbox-${notice.id}"))).performScrollTo().performClick()
        compose.waitUntil(90_000) { model.state.value.leaveRequestId == notice.sourceId && model.state.value.leavePage.items.any { it.id == notice.sourceId } }
        waitReady()
        assertEquals(notice.sourceId, model.state.value.leaveRequestId)
        assertEquals("mine", model.state.value.leaveScope)
        assertEquals(listOf(notice.sourceId), model.state.value.leavePage.items.map { it.id })
        tag("leave-show-all").assertExists()
        qa.screenshot("current-exact-notification")
        tag("leave-show-all").performScrollTo().performClick()
        compose.waitUntil(90_000) { model.state.value.leaveRequestId == null && model.state.value.leavePage.items.any { it.id == arg("sickRequestId") } }
        waitReady()
        assertNull(model.state.value.leaveRequestId)
        val sickId = arg("sickRequestId")
        val proofFilename = arg("proofFilename")
        assertTrue(model.state.value.leavePage.items.any { it.id == sickId && it.leaveType == "sick" })
        compose.onNode(hasScrollToIndexAction()).performScrollToNode(hasTestTag("leave-evidence-$sickId"))
        tag("leave-evidence-$sickId").performClick()
        val uploadLabel = qa.text(R.string.inline_choose_and_upload_evidence_2011f1d0)
        compose.waitUntil(60_000) { runCatching { compose.onNodeWithText(uploadLabel).assertIsEnabled(); true }.getOrDefault(false) }
        qa.screenshot("current-sick-proof")
        assertTrue(model.state.value.leavePage.items.size > 1)
        compose.onNodeWithText(uploadLabel).performScrollTo().performClick()
        Thread.sleep(2500)
        rawShot("current-picker-before")
        val picked = run {
            val deadline = System.currentTimeMillis() + 20_000
            var success = false
            while (System.currentTimeMillis() < deadline && !success) {
                success = pickerClickText(proofFilename)
                if (!success) Thread.sleep(300)
            }
            success
        }
        if (!picked) {
            val root = InstrumentationRegistry.getInstrumentation().uiAutomation.rootInActiveWindow
            System.err.println("Picker package=" + root?.packageName + "; matching nodes=" + root?.findAccessibilityNodeInfosByText("qa-synthetic")?.size)
            root?.findAccessibilityNodeInfosByText("qa-synthetic")?.forEach { node ->
                System.err.println("Picker target: class=${node.className} text=${node.text} desc=${node.contentDescription} clickable=${node.isClickable} parent=${node.parent?.className} parentClickable=${node.parent?.isClickable}")
            }
        }
        assertTrue("Synthetic file not visible in system picker", picked)
        try {
            compose.waitUntil(15_000) {
                runCatching { runBlocking { qa.api().leaveAttachments(arg("companyId"), sickId).any { it.filename == proofFilename } } }.getOrDefault(false)
            }
        } catch (error: Throwable) {
            val instrumentation = InstrumentationRegistry.getInstrumentation()
            System.err.println("Upload timeout; foreground package=" + instrumentation.uiAutomation.rootInActiveWindow?.packageName)
            instrumentation.uiAutomation.takeScreenshot()?.let { bitmap ->
                File(instrumentation.targetContext.getExternalFilesDir(null), "qa-current-upload-failure.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
                bitmap.recycle()
            }
            runCatching { compose.onRoot().printToLog("CurrentUploadFailure") }
            throw error
        }
        val uploaded = runBlocking { qa.api().leaveAttachments(arg("companyId"), sickId).single { it.filename == proofFilename } }
        val bytes = runBlocking { qa.api().leaveAttachmentFile(arg("companyId"), uploaded.id) }
        assertArrayEquals(android.util.Base64.decode(arg("expectedPngBase64"), android.util.Base64.DEFAULT), bytes)
        compose.waitUntil(30_000) { compose.onAllNodesWithText(proofFilename).fetchSemanticsNodes().isNotEmpty() }
        qa.screenshot("current-sick-proof-uploaded")
    }
}
