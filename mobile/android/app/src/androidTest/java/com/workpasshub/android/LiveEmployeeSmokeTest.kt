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
        val number = args.getString("employeeNumber") ?: ""
        val password = args.getString("password") ?: ""
        assumeTrue("Supply server, employeeNumber and password for a dedicated employee test account", server.isNotEmpty() && number.isNotEmpty() && password.isNotEmpty())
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

        // 0.15+: company search + HR-issued employee number; the service address is build-time.
        val ui = QaUi(compose)
        ui.login()
        waitFor(R.string.home)
        waitForNetwork()
        // Since a31ae6d2 (0.14.1) the bottom bar uses compact labels; address items by their nav tags.
        compose.onNodeWithTag("nav-home").assertIsDisplayed().assertIsSelected()
        node(R.string.record_time).assertDoesNotExist()
        node(R.string.people).assertDoesNotExist()
        node(R.string.face_attendance).assertExists()
        screenshot("home")
        compose.onNodeWithTag("nav-time").performClick()
        waitFor(R.string.all_statuses)
        waitForNetwork()
        node(R.string.all_statuses).assertIsDisplayed()
        screenshot("time")
        compose.onNodeWithTag("nav-profile").performClick()
        waitFor(R.string.role_employee)
        // 0.15.0 (d9bdb059): the profile shows the employee number, not the email.
        compose.onNodeWithText(number).assertIsDisplayed()
        ui.assertProfileIdentity()
        node(R.string.role_employee).assertIsDisplayed()
        screenshot("profile")
        // Since d9bdb059 (0.15.0) appearance/company/security sections push sign-out below the fold.
        node(R.string.sign_out).performScrollTo().performClick()
        node(R.string.sign_out_confirm).assertIsDisplayed()
        compose.onAllNodesWithText(text(R.string.sign_out)).onLast().performClick()
        waitFor(R.string.sign_in)
        node(R.string.sign_in).assertIsDisplayed()
        screenshot("signed-out")
    }
}
