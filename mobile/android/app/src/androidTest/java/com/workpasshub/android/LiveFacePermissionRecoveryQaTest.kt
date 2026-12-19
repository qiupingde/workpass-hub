package com.workpasshub.android

import android.Manifest
import android.os.ParcelFileDescriptor
import android.accessibilityservice.AccessibilityService
import android.view.accessibility.AccessibilityNodeInfo
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.workpasshub.android.ui.WorkPassViewModel
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Isolated service and synthetic GPS only; no photo or attendance is submitted. */
@RunWith(AndroidJUnit4::class)
class LiveFacePermissionRecoveryQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private fun tag(value: String) = compose.onNodeWithTag(value)

    @Test fun deniedPermissionOpensApplicationSettingsAndRefreshesAfterGrant() {
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
        if (model.tenantLogin.state.value.selected != null) tag("login-change-company").performScrollTo().performClick()
        tag("login-company-search").performTextReplacement("JOURNEY2026")
        compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
        assertFalse(model.tenantLogin.state.value.searchFailed)
        tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
        tag("login-employee-number").performTextReplacement(qa.arg("employeeNumber"))
        tag("login-password").performTextReplacement(qa.arg("password"))
        tag("login-password").performImeAction()
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot != null || model.state.value.error != null) }
        assertNull(model.state.value.error)
        val automation = InstrumentationRegistry.getInstrumentation().uiAutomation
        val stopDialogWatcher = AtomicBoolean(false)
        val deniedDialogs = AtomicInteger(0)
        val watcher = Thread {
            while (!stopDialogWatcher.get()) {
                val root = automation.rootInActiveWindow
                val deny = listOf("com.android.packageinstaller:id/permission_deny_button", "com.android.permissioncontroller:id/permission_deny_button")
                    .flatMap { root?.findAccessibilityNodeInfosByViewId(it) ?: emptyList() }.firstOrNull()
                if (deny?.performAction(AccessibilityNodeInfo.ACTION_CLICK) == true) deniedDialogs.incrementAndGet()
                Thread.sleep(100)
            }
        }.apply { isDaemon = true; start() }
        try {
            compose.runOnIdle { model.beginFace("clock_in") }
            compose.waitUntil(90_000) { model.state.value.faceSites.discovery != null || model.state.value.error != null }
            assertNull(model.state.value.error)
            assertEquals("denied", model.state.value.faceSites.location?.status)
            assertTrue("First system permission request was not observed", deniedDialogs.get() >= 1)
            val initialDialogs = deniedDialogs.get()
            compose.runOnIdle { model.closeFace() }
            compose.waitUntil(20_000) { !model.state.value.faceScreen }
            compose.runOnIdle { model.beginFace("clock_in") }
            compose.waitUntil(90_000) { !model.state.value.busy && (model.state.value.faceSites.discovery != null || model.state.value.error != null) }
            assertNull(model.state.value.error)
            assertEquals("denied", model.state.value.faceSites.location?.status)
            assertEquals("Re-entry must not show another system prompt", initialDialogs, deniedDialogs.get())
        } finally {
            stopDialogWatcher.set(true); watcher.join(1000)
        }
        tag("face-site-continue").performScrollTo().assertIsNotEnabled()
        tag("face-site-app-settings").performScrollTo().performClick()
        val deadline = System.currentTimeMillis() + 20_000
        while (System.currentTimeMillis() < deadline && automation.rootInActiveWindow?.packageName?.toString() != "com.android.settings") Thread.sleep(100)
        assertEquals("com.android.settings", automation.rootInActiveWindow?.packageName?.toString())
        // Grant via test automation, rather than claiming that the system settings UI was manually operated.
        ParcelFileDescriptor.AutoCloseInputStream(automation.executeShellCommand("pm grant ${compose.activity.packageName} ${Manifest.permission.ACCESS_FINE_LOCATION}")).bufferedReader().use { assertEquals("", it.readText().trim()) }
        ParcelFileDescriptor.AutoCloseInputStream(automation.executeShellCommand("pm grant ${compose.activity.packageName} ${Manifest.permission.ACCESS_COARSE_LOCATION}")).bufferedReader().use { assertEquals("", it.readText().trim()) }
        assertTrue(automation.performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK))
        compose.waitUntil(20_000) { runCatching { tag("face-site-refresh").assertExists(); true }.getOrDefault(false) }
        tag("face-site-refresh").performScrollTo().performClick()
        compose.waitUntil(90_000) { !model.state.value.busy && model.state.value.faceSites.location?.status == "captured" && model.state.value.faceSites.discovery != null }
        assertEquals("captured", model.state.value.faceSites.location?.status)
        assertTrue(model.state.value.faceSites.discovery!!.total > 0)
        assertNull(model.state.value.error)
    }
}
