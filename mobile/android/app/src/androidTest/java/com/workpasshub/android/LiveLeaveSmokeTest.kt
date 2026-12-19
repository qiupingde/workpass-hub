package com.workpasshub.android

import android.graphics.Bitmap
import android.view.View
import android.widget.DatePicker
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.espresso.Espresso.onView
import androidx.test.espresso.UiController
import androidx.test.espresso.ViewAction
import androidx.test.espresso.action.ViewActions.click
import androidx.test.espresso.matcher.ViewMatchers.*
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.workpasshub.android.data.WorkPassApi
import kotlinx.coroutines.runBlocking
import org.hamcrest.Matcher
import org.junit.Assert.assertEquals
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.time.LocalDate
import java.time.ZoneId

/** Writes clearly labelled records only when explicitly enabled for a dedicated test company. */
@RunWith(AndroidJUnit4::class)
class LiveLeaveSmokeTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val args get() = InstrumentationRegistry.getArguments()
    private fun text(id: Int) = compose.activity.getString(id)
    private fun node(id: Int) = compose.onNodeWithText(text(id))
    private fun waitFor(id: Int) = compose.waitUntil(60_000) { compose.onAllNodesWithText(text(id)).fetchSemanticsNodes().isNotEmpty() }
    private fun idleNetwork() { compose.waitUntil(60_000) { compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.ProgressBarRangeInfo)).fetchSemanticsNodes().isEmpty() }; node(R.string.error_title).assertDoesNotExist() }
    private fun api() = WorkPassApi((compose.activity.application as WorkPassApplication).sessionStore, args.getString("server")!!, true)
    private fun screenshot(name: String) {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        instrumentation.uiAutomation.takeScreenshot().let { bitmap ->
            File(instrumentation.targetContext.getExternalFilesDir(null), "smoke-$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }; bitmap.recycle()
        }
    }
    /** 0.15+: company search + HR-issued employee number (see QaUi.login). */
    private fun login(role: String) { QaUi(compose).login(role); idleNetwork() }
    private fun logout() {
        QaUi(compose).logout()
    }
    /** Taps a row action until its LeaveActionDialog is open: a just-shown Snackbar can cover a row scrolled to the bottom edge and swallow the tap. */
    private fun openLeaveAction(tag: String) {
        compose.waitUntil(30_000) {
            if (compose.onAllNodesWithTag("leave-action-confirm").fetchSemanticsNodes().isEmpty()) {
                compose.onNodeWithTag(tag).performScrollTo().performClick(); compose.waitForIdle()
            }
            compose.onAllNodesWithTag("leave-action-confirm").fetchSemanticsNodes().isNotEmpty()
        }
    }
    private fun confirmLeaveAction() {
        // LeaveActionDialog (15647a45): its confirm button is tagged and only enabled once the row is actionable.
        compose.waitUntil(30_000) { runCatching { compose.onNodeWithTag("leave-action-confirm").assertIsEnabled(); true }.getOrDefault(false) }
        compose.onNodeWithTag("leave-action-confirm").performClick()
    }
    private fun submit(reason: String, date: LocalDate): String {
        compose.onNodeWithTag("nav-leave").performClick(); waitFor(R.string.leave_title); idleNetwork()
        node(R.string.leave_new).performClick()
        compose.onNode(hasText(text(R.string.leave_start), substring = true) and hasClickAction()).performClick()
        onView(isAssignableFrom(DatePicker::class.java)).perform(object : ViewAction {
            override fun getDescription() = "Select the dedicated smoke test date"
            override fun getConstraints(): Matcher<View> = isAssignableFrom(DatePicker::class.java)
            override fun perform(controller: UiController, view: View) { (view as DatePicker).updateDate(date.year, date.monthValue - 1, date.dayOfMonth); controller.loopMainThreadUntilIdle() }
        })
        onView(withId(android.R.id.button1)).perform(click())
        node(R.string.leave_reason).performTextReplacement(reason)
        // The open IME covers the bottom of the form, so a click on the scrolled-to send button
        // lands on the keyboard. Dismiss it first, as a user would.
        androidx.test.espresso.Espresso.closeSoftKeyboard()
        // Submit is enabled only once the server preview for this exact draft has arrived.
        compose.waitUntil(60_000) { runCatching { compose.onNodeWithTag("leave-submit").assertIsEnabled(); true }.getOrDefault(false) }
        compose.onNodeWithTag("leave-submit").performScrollTo().performClick()
        waitFor(R.string.leave_title); idleNetwork()
        compose.onNodeWithText(reason).assertExists()
        return runBlocking { val api = api(); val company = args.getString("companyId") ?: api.bootstrap().company!!.id; api.leaves(company, "mine").items.single { it.reason == reason }.id }
    }
    @Test fun requestWithdrawalAndIndependentHrApproval() {
        assumeTrue(args.getString("allowWrites") == "true" && !args.getString("hrEmail").isNullOrBlank())
        val suffix = System.currentTimeMillis()
        val cancelledReason = "Android UI smoke withdrawal $suffix"
        val approvedReason = "Android UI smoke approval $suffix"
        val date = args.getString("leaveDate")?.let(LocalDate::parse) ?: LocalDate.now(ZoneId.of("Asia/Singapore")).plusDays(45)
        login("employee")
        val cancelledId = submit(cancelledReason, date)
        // The row's withdraw button stays disabled while the post-submit refresh is busy.
        compose.waitUntil(30_000) { runCatching { compose.onNodeWithTag("leave-cancel-$cancelledId").assertIsEnabled(); true }.getOrDefault(false) }
        openLeaveAction("leave-cancel-$cancelledId")
        confirmLeaveAction(); idleNetwork()
        runBlocking { val api = api(); val company = args.getString("companyId") ?: api.bootstrap().company!!.id; assertEquals("cancelled", api.leaves(company, "mine").items.single { it.id == cancelledId }.status) }
        val approvedId = submit(approvedReason, date.plusDays(1))
        screenshot("leave-submitted")
        logout(); login("hr")
        compose.onNodeWithTag("nav-leave").performClick(); waitFor(R.string.leave_title); idleNetwork()
        if (compose.onAllNodesWithText(text(R.string.leave_review)).fetchSemanticsNodes().isNotEmpty()) node(R.string.leave_review).performClick()
        idleNetwork()
        compose.waitUntil(30_000) { runCatching { compose.onNodeWithTag("leave-approve-$approvedId").assertIsEnabled(); true }.getOrDefault(false) }
        openLeaveAction("leave-approve-$approvedId")
        node(R.string.leave_review_reason).performTextReplacement("Dedicated Android integration test approval")
        confirmLeaveAction(); idleNetwork(); screenshot("leave-approved-hr")
        logout(); login("employee")
        compose.onNodeWithTag("nav-leave").performClick(); waitFor(R.string.leave_title); idleNetwork()
        compose.onNodeWithText(approvedReason).assertExists()
        runBlocking { val api = api(); val company = args.getString("companyId") ?: api.bootstrap().company!!.id; assertEquals("approved", api.leaves(company, "mine").items.single { it.id == approvedId }.status) }
        screenshot("leave-approved-employee"); logout()
    }
}
