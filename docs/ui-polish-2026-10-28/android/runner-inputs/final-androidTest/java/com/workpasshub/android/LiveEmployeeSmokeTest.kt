package com.workpasshub.android

import android.graphics.Bitmap
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/** Opt-in integration check against a real test company. No accounts or responses are embedded. */
@RunWith(AndroidJUnit4::class)
class LiveEmployeeSmokeTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

    @Test fun employeeSignsInReadsOwnWorkspaceAndSignsOut() {
        val args = InstrumentationRegistry.getArguments()
        val server = args.getString("server") ?: ""
        val email = args.getString("email") ?: ""
        val password = args.getString("password") ?: ""
        assumeTrue("Supply server, email and password for a dedicated employee test account", server.isNotEmpty() && email.isNotEmpty() && password.isNotEmpty())
        fun text(id: Int) = compose.activity.getString(id)
        fun node(id: Int) = compose.onNodeWithText(text(id))
        fun waitFor(id: Int) = compose.waitUntil(90_000) { compose.onAllNodesWithText(text(id)).fetchSemanticsNodes().isNotEmpty() }
        fun waitForNetwork() = compose.waitUntil(90_000) { compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.ProgressBarRangeInfo)).fetchSemanticsNodes().isEmpty() }
        fun screenshot(name: String) {
            val instrumentation = InstrumentationRegistry.getInstrumentation()
            instrumentation.uiAutomation.takeScreenshot().let { bitmap ->
                File(instrumentation.targetContext.getExternalFilesDir(null), "smoke-$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
                bitmap.recycle()
            }
        }

        node(R.string.server_address).performTextReplacement(server)
        node(R.string.email).performTextReplacement(email)
        node(R.string.password).performTextReplacement(password)
        node(R.string.password).performImeAction()
        waitFor(R.string.home)
        waitForNetwork()
        node(R.string.home).assertIsDisplayed()
        node(R.string.record_time).assertDoesNotExist()
        node(R.string.people).assertDoesNotExist()
        node(R.string.face_attendance).assertExists()
        screenshot("home")
        node(R.string.time).performClick()
        waitFor(R.string.all_statuses)
        waitForNetwork()
        node(R.string.all_statuses).assertIsDisplayed()
        screenshot("time")
        node(R.string.profile).performClick()
        waitFor(R.string.role_employee)
        compose.onNodeWithText(email).assertIsDisplayed()
        node(R.string.role_employee).assertIsDisplayed()
        screenshot("profile")
        node(R.string.sign_out).performClick()
        node(R.string.sign_out_confirm).assertIsDisplayed()
        compose.onAllNodesWithText(text(R.string.sign_out)).onLast().performClick()
        waitFor(R.string.sign_in)
        node(R.string.sign_in).assertIsDisplayed()
        screenshot("signed-out")
    }
}
