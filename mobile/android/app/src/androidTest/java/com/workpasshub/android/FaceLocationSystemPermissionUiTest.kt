package com.workpasshub.android

import android.Manifest
import android.content.Context
import android.content.ContextWrapper
import android.app.Activity
import android.content.pm.PackageManager
import android.view.accessibility.AccessibilityNodeInfo
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material3.Button
import androidx.compose.material3.Text
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.workpasshub.android.ui.FaceLocationEntryEffect
import com.workpasshub.android.ui.FaceLocationPromptHistory
import com.workpasshub.android.ui.faceLocationWasRequested
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Permission controller exercise on an isolated test app; no GPS fix or network. */
@RunWith(AndroidJUnit4::class)
class FaceLocationSystemPermissionUiTest {
    @get:Rule val compose = createComposeRule()

    @Test fun denialDoesNotTriggerAnotherSystemRequestOnReentry() {
        val visible = mutableStateOf(true)
        val requests = AtomicInteger(0)
        val callbacks = AtomicInteger(0)
        val refreshes = AtomicInteger(0)
        val deniedDialogs = AtomicInteger(0)
        val stop = AtomicBoolean(false)
        val target = InstrumentationRegistry.getInstrumentation().targetContext
        val history = FaceLocationPromptHistory(target.getSharedPreferences("face_system_test_" + UUID.randomUUID(), Context.MODE_PRIVATE))
        val automation = InstrumentationRegistry.getInstrumentation().uiAutomation
        val watcher = Thread {
            while (!stop.get()) {
                val root = automation.rootInActiveWindow
                // Android 11+ labels the repeated prompt's deny action "Don't allow" with a separate id.
                val deny = listOf("com.android.packageinstaller:id/permission_deny_button", "com.android.permissioncontroller:id/permission_deny_button",
                    "com.android.permissioncontroller:id/permission_deny_and_dont_ask_again_button")
                    .flatMap { root?.findAccessibilityNodeInfosByViewId(it) ?: emptyList() }.firstOrNull()
                if (deny?.performAction(AccessibilityNodeInfo.ACTION_CLICK) == true) deniedDialogs.incrementAndGet()
                Thread.sleep(100)
            }
        }.apply { isDaemon = true; start() }
        try {
            compose.setContent {
                if (visible.value) {
                    val context = LocalContext.current
                    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { callbacks.incrementAndGet() }
                    val request: () -> Unit = {
                        history.markRequested()
                        requests.incrementAndGet()
                        launcher.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION))
                    }
                    FaceLocationEntryEffect("clock_in", false, false,
                        { listOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION).any { ContextCompat.checkSelfPermission(context, it) == PackageManager.PERMISSION_GRANTED } },
                        {
                            val activity = context.testPermissionActivity()
                            val rationale = activity == null || listOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION).any { ActivityCompat.shouldShowRequestPermissionRationale(activity, it) }
                            // Simulate an upgrade from a version with no saved marker.
                            faceLocationWasRequested(false, rationale)
                        }, request, { refreshes.incrementAndGet() })
                    Button(onClick = request) { Text("Retry location") }
                }
            }
            compose.waitUntil(30_000) { callbacks.get() >= 1 }
            assertTrue("Expected to deny a real system permission prompt", deniedDialogs.get() >= 1)
            assertEquals(1, requests.get())
            compose.runOnIdle { visible.value = false }
            compose.waitForIdle()
            compose.runOnIdle { visible.value = true }
            compose.waitUntil(30_000) { refreshes.get() >= 1 }
            assertEquals(1, requests.get())
            compose.onNodeWithText("Retry location").performClick()
            compose.waitUntil(30_000) { callbacks.get() >= 2 }
            assertEquals(2, requests.get())
        } finally {
            stop.set(true)
            watcher.join(1000)
        }
    }
}

private tailrec fun Context.testPermissionActivity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.testPermissionActivity()
    else -> null
}
