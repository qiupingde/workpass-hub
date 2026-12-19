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
import com.workpasshub.android.ui.WorkPassViewModel
import androidx.lifecycle.ViewModelProvider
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
    private val model get() = compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] }
    private fun tagged(tag: String) = compose.onAllNodesWithTag(tag).fetchSemanticsNodes().isNotEmpty()
    /** HR-issued employee number (工号) for a QA role; `employee` uses `employeeNumber`. */
    fun employeeNumber(role: String): String = when (role) {
        "employee" -> arg("employeeNumber")
        "foreman" -> args.getString("foremanNumber") ?: arg("supervisorNumber")
        else -> arg("${role}Number")
    }
    /**
     * 0.15+ tenant sign-in: search the public company directory, select the exact company,
     * then 工号 + password. A first sign-in of a managed account must replace its
     * one-time password (`newPassword` argument) before the workspace opens.
     */
    fun login(role: String = "employee", password: String = arg("password")) {
        // The employee sign-in endpoint enforces a 1 s minimum interval per client.
        Thread.sleep(1_500)
        compose.waitUntil(60_000) { tagged("login-company-search") || tagged("login-employee-number") }
        val companyId = arg("companyId")
        if (model.tenantLogin.state.value.selected?.id != companyId) {
            if (tagged("login-change-company")) compose.onNodeWithTag("login-change-company").performScrollTo().performClick()
            val query = args.getString("companySearch") ?: args.getString("companyCode") ?: arg("companyName")
            compose.onNodeWithTag("login-company-search").performScrollTo().performTextReplacement(query)
            compose.waitUntil(60_000) { model.tenantLogin.state.value.let { it.searched || it.searchFailed } }
            if (model.tenantLogin.state.value.searchFailed) throw AssertionError("Company discovery failed")
            compose.onNodeWithTag("login-company-$companyId").performScrollTo().performClick()
        }
        compose.onNodeWithTag("login-selected-company").assertTextEquals(arg("companyName"))
        try {
            compose.onNodeWithTag("login-employee-number").performScrollTo().performTextReplacement(employeeNumber(role))
            compose.onNodeWithTag("login-password").performScrollTo().performTextReplacement(password)
            compose.onNodeWithTag("login-password").performImeAction()
        } catch (_: Throwable) { throw AssertionError("Credential entry failed; sensitive details omitted") }
        compose.waitUntil(60_000) {
            val s = model.state.value
            !s.loading && !s.busy && (s.boot != null || s.error != null || model.tenantLogin.state.value.passwordChangeRequired)
        }
        if (model.tenantLogin.state.value.passwordChangeRequired) {
            val next = arg("newPassword")
            compose.onNodeWithTag("login-current-password").performScrollTo().performTextReplacement(password)
            compose.onNodeWithTag("login-new-password").performScrollTo().performTextReplacement(next)
            compose.onNodeWithTag("login-confirm-password").performScrollTo().performTextReplacement(next)
            compose.onNodeWithTag("login-change-password").performScrollTo().performClick()
        }
        waitFor(R.string.home); idle()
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
    /** Since 0.15.0 (d9bdb059) the profile shows the company and HR-issued employee number, never the email. */
    fun assertProfileIdentity(role: String = "employee", number: String = employeeNumber(role)) {
        compose.onNodeWithText(number).assertExists()
        args.getString("${role}Email")?.let { compose.onAllNodesWithText(it).assertCountEquals(0) }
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
        nav("profile")
        // After performScrollTo the button sits just above the bottom bar, where a still-visible
        // Snackbar (e.g. "leave request updated") swallows the injected tap. Retry until the
        // confirmation dialog is really open instead of clicking the same button twice.
        val dialogOpen = { compose.onAllNodesWithText(text(R.string.sign_out_confirm)).fetchSemanticsNodes().isNotEmpty() }
        compose.waitUntil(15_000) {
            if (!dialogOpen()) { node(R.string.sign_out).performScrollTo().performClick(); compose.waitForIdle() }
            dialogOpen()
        }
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
