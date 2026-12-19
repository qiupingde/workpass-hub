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
    private fun login(email: String) {
        if (args.getString("qa") == "true") Thread.sleep(11_000)
        node(R.string.server_address).performTextReplacement(args.getString("server")!!)
        node(R.string.email).performTextReplacement(email)
        node(R.string.password).performTextReplacement(args.getString("password")!!)
        node(R.string.password).performImeAction()
        waitFor(R.string.home); idleNetwork()
        args.getString("companyName")?.let { QaUi(compose).selectCompany(it) }
    }
    private fun logout() {
        node(R.string.profile).performClick(); node(R.string.sign_out).performScrollTo().performClick()
        compose.onAllNodesWithText(text(R.string.sign_out)).onLast().performClick(); waitFor(R.string.sign_in)
    }
    private fun submit(reason: String, date: LocalDate): String {
        node(R.string.leave).performClick(); waitFor(R.string.leave_title); idleNetwork()
        node(R.string.leave_new).performClick()
        compose.onNode(hasText(text(R.string.leave_start), substring = true) and hasClickAction()).performClick()
        onView(isAssignableFrom(DatePicker::class.java)).perform(object : ViewAction {
            override fun getDescription() = "Select the dedicated smoke test date"
            override fun getConstraints(): Matcher<View> = isAssignableFrom(DatePicker::class.java)
            override fun perform(controller: UiController, view: View) { (view as DatePicker).updateDate(date.year, date.monthValue - 1, date.dayOfMonth); controller.loopMainThreadUntilIdle() }
        })
        onView(withId(android.R.id.button1)).perform(click())
        node(R.string.leave_reason).performTextReplacement(reason)
        node(R.string.leave_send).performScrollTo().performClick()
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
        login(args.getString("email")!!)
        val cancelledId = submit(cancelledReason, date)
        compose.onNodeWithTag("leave-cancel-$cancelledId").performScrollTo().performClick()
        node(R.string.confirm).performClick(); idleNetwork()
        runBlocking { val api = api(); val company = args.getString("companyId") ?: api.bootstrap().company!!.id; assertEquals("cancelled", api.leaves(company, "mine").items.single { it.id == cancelledId }.status) }
        val approvedId = submit(approvedReason, date.plusDays(1))
        screenshot("leave-submitted")
        logout(); login(args.getString("hrEmail")!!)
        node(R.string.leave).performClick(); waitFor(R.string.leave_title); idleNetwork()
        if (compose.onAllNodesWithText(text(R.string.leave_review)).fetchSemanticsNodes().isNotEmpty()) node(R.string.leave_review).performClick()
        idleNetwork()
        compose.onNodeWithTag("leave-approve-$approvedId").performScrollTo().performClick()
        node(R.string.leave_review_reason).performTextReplacement("Dedicated Android integration test approval")
        node(R.string.confirm).performClick(); idleNetwork(); screenshot("leave-approved-hr")
        logout(); login(args.getString("email")!!)
        node(R.string.leave).performClick(); waitFor(R.string.leave_title); idleNetwork()
        compose.onNodeWithText(approvedReason).assertExists()
        runBlocking { val api = api(); val company = args.getString("companyId") ?: api.bootstrap().company!!.id; assertEquals("approved", api.leaves(company, "mine").items.single { it.id == approvedId }.status) }
        screenshot("leave-approved-employee"); logout()
    }
}
