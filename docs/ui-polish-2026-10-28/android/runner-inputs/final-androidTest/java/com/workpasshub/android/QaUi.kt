package com.workpasshub.android

import android.graphics.Bitmap
import android.view.View
import android.widget.DatePicker
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.AndroidComposeTestRule
import androidx.test.ext.junit.rules.ActivityScenarioRule
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.espresso.Espresso.onView
import androidx.test.espresso.UiController
import androidx.test.espresso.ViewAction
import androidx.test.espresso.action.ViewActions.click
import androidx.test.espresso.matcher.ViewMatchers.*
import org.hamcrest.Matcher
import com.workpasshub.android.data.WorkPassApi
import kotlinx.coroutines.runBlocking
import java.io.File
import java.time.LocalDate

/** Only local test arguments supply accounts; no credentials or fixtures are shipped in the app. */
internal class QaUi(val compose: AndroidComposeTestRule<ActivityScenarioRule<MainActivity>, MainActivity>) {
    val args = InstrumentationRegistry.getArguments()
    fun arg(name: String): String = requireNotNull(args.getString(name)) { "Missing QA argument: $name" }
    fun text(id: Int) = compose.activity.getString(id)
    fun node(id: Int) = compose.onNodeWithText(text(id))
    fun waitFor(id: Int) = compose.waitUntil(60_000) { compose.onAllNodesWithText(text(id)).fetchSemanticsNodes().isNotEmpty() }
    fun idle() {
        compose.waitUntil(60_000) { compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.ProgressBarRangeInfo)).fetchSemanticsNodes().isEmpty() }
        node(R.string.error_title).assertDoesNotExist()
    }
    fun api() = WorkPassApi((compose.activity.application as WorkPassApplication).sessionStore, arg("server"), true)
    fun login(role: String = "employee") {
        // Respect better-auth's default 3 requests / 10 seconds; do not weaken the real service.
        Thread.sleep(11_000)
        node(R.string.server_address).performScrollTo().performTextReplacement(arg("server"))
        node(R.string.email).performScrollTo().performTextReplacement(arg("${role}Email"))
        node(R.string.password).performScrollTo().performTextReplacement(arg("password"))
        node(R.string.password).performImeAction(); waitFor(R.string.home); idle()
        selectCompany(arg("companyName"))
    }
    fun selectCompany(name: String) {
        val current = runBlocking { api().bootstrap((compose.activity.application as WorkPassApplication).sessionStore.get("company")).company!!.name }
        if (current != name) {
            compose.onNodeWithText(current).performClick()
            compose.onNodeWithText(name).performClick(); idle()
        }
        compose.onNodeWithText(name).assertExists()
    }
    fun nav(destination: String) { compose.onNodeWithTag("nav-$destination").performClick(); idle() }
    fun selectDate(date: LocalDate) {
        onView(isAssignableFrom(DatePicker::class.java)).perform(object : ViewAction {
            override fun getDescription()="Select isolated QA work date"
            override fun getConstraints(): Matcher<View> = isAssignableFrom(DatePicker::class.java)
            override fun perform(controller: UiController, view: View) { (view as DatePicker).updateDate(date.year,date.monthValue-1,date.dayOfMonth);controller.loopMainThreadUntilIdle() }
        })
        onView(withId(android.R.id.button1)).perform(click())
    }
    fun logout() {
        nav("profile"); node(R.string.sign_out).performScrollTo().performClick()
        compose.onAllNodesWithText(text(R.string.sign_out)).onLast().performClick(); waitFor(R.string.sign_in)
    }
    fun inbox() {
        nav("home")
        val unread = runBlocking { api().inbox(arg("companyId")).unread }
        val label = compose.activity.getString(R.string.inbox_unread_count, unread)
        compose.onNodeWithTag("home-list").performScrollToNode(hasText(label))
        compose.onNodeWithText(label).performClick(); idle()
    }
    fun screenshot(name: String) {
        compose.waitForIdle()
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        instrumentation.waitForIdleSync(); Thread.sleep(250)
        instrumentation.uiAutomation.takeScreenshot().let { bitmap ->
            File(instrumentation.targetContext.getExternalFilesDir(null), "qa-$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }; bitmap.recycle()
        }
    }
}
