package com.workpasshub.android

import android.Manifest
import android.view.accessibility.AccessibilityNodeInfo
import android.graphics.Bitmap
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.workpasshub.android.data.WorkPassApi
import com.workpasshub.android.data.singaporeToday
import kotlinx.coroutines.runBlocking
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/** Tests capture and retake only. An emulator photo is never submitted as proof of a real person. */
@RunWith(AndroidJUnit4::class)
class LiveCameraSmokeTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    @Test fun cameraPermissionCapturePreviewAndRetake() {
        val args = InstrumentationRegistry.getArguments()
        assumeTrue(args.getString("camera") == "true")
        fun text(id: Int) = compose.activity.getString(id)
        fun node(id: Int) = compose.onNodeWithText(text(id))
        fun waitFor(id: Int) = compose.waitUntil(60_000) { compose.onAllNodesWithText(text(id)).fetchSemanticsNodes().isNotEmpty() }
        fun idleNetwork() = compose.waitUntil(60_000) { compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.ProgressBarRangeInfo)).fetchSemanticsNodes().isEmpty() }
        fun screenshot(name: String) {
            compose.waitForIdle()
            val instrumentation = InstrumentationRegistry.getInstrumentation()
            instrumentation.waitForIdleSync()
            // Pixel capture follows the committed frame; allow the render thread to present it.
            Thread.sleep(250)
            instrumentation.uiAutomation.takeScreenshot().let { bitmap ->
                File(instrumentation.targetContext.getExternalFilesDir(null), "smoke-$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }; bitmap.recycle()
            }
        }
        if (args.getString("qa") == "true") Thread.sleep(11_000)
        node(R.string.server_address).performTextReplacement(args.getString("server")!!)
        node(R.string.email).performTextReplacement(args.getString("email")!!)
        node(R.string.password).performTextReplacement(args.getString("password")!!)
        node(R.string.password).performImeAction(); waitFor(R.string.home); idleNetwork()
        args.getString("companyName")?.let { QaUi(compose).selectCompany(it) }
        val api = WorkPassApi((compose.activity.application as WorkPassApplication).sessionStore, args.getString("server")!!, true)
        val company = args.getString("companyId") ?: runBlocking { api.bootstrap().company!!.id }
        val open = runBlocking { api.faceState(company).clock.openSession }
        if (args.getString("cameraEnroll") == "true") {
            node(R.string.face_register).performScrollTo().performClick()
        } else if (open == null) {
            val site = runBlocking { api.sites(company, singaporeToday()).items.first() }
            node(R.string.choose_site).performScrollTo().performClick()
            compose.onNodeWithText(site.name).performClick()
            node(R.string.clock_in).performScrollTo().performClick()
        } else node(R.string.clock_out).performScrollTo().performClick()
        waitFor(R.string.face_capture_title)
        node(R.string.camera_permission).assertIsDisplayed(); screenshot("camera-permission")
        if (args.getString("qa") == "true") {
            node(R.string.allow_camera).performClick()
            val automation = InstrumentationRegistry.getInstrumentation().uiAutomation
            compose.waitUntil(15_000) { automation.rootInActiveWindow?.findAccessibilityNodeInfosByViewId("com.android.permissioncontroller:id/permission_deny_button")?.isNotEmpty() == true }
            automation.rootInActiveWindow.findAccessibilityNodeInfosByViewId("com.android.permissioncontroller:id/permission_deny_button").single().performAction(AccessibilityNodeInfo.ACTION_CLICK)
            waitFor(R.string.camera_permission); node(R.string.capture).assertDoesNotExist(); screenshot("camera-denied")
        }
        InstrumentationRegistry.getInstrumentation().uiAutomation.grantRuntimePermission(compose.activity.packageName, Manifest.permission.CAMERA)
        compose.activityRule.scenario.recreate()
        waitFor(R.string.capture)
        compose.waitUntil(30_000) { runCatching { node(R.string.capture).assertIsEnabled(); true }.getOrDefault(false) }
        screenshot("camera-preview")
        node(R.string.capture).performScrollTo().performClick(); waitFor(R.string.retake)
        compose.onNodeWithContentDescription(text(R.string.photo_description)).assertIsDisplayed(); screenshot("camera-photo")
        if (args.getString("cameraEnroll") == "true") node(R.string.submit_photo).performScrollTo().assertIsNotEnabled()
        node(R.string.retake).performScrollTo().performClick(); waitFor(R.string.capture)
        compose.onNodeWithContentDescription(text(R.string.back)).performClick(); waitFor(R.string.home)
        node(R.string.error_title).assertDoesNotExist()
    }
}
