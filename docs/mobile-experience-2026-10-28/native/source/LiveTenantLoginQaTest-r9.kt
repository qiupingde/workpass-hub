package com.workpasshub.android

import android.content.Context
import android.content.res.Configuration
import android.graphics.Bitmap
import android.os.Build
import android.view.View
import android.widget.DatePicker
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.espresso.Espresso.onView
import androidx.test.espresso.UiController
import androidx.test.espresso.ViewAction
import androidx.test.espresso.action.ViewActions.click
import androidx.test.espresso.matcher.ViewMatchers.*
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.workpasshub.android.data.normalizedEmployeeNumber
import com.workpasshub.android.ui.*
import kotlinx.serialization.json.*
import org.hamcrest.Matcher
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.time.YearMonth

/** Real tenant sign-in and native clicks only. No email login, mocked API, or injected UI state. */
@RunWith(AndroidJUnit4::class)
class LiveTenantLoginQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val args by lazy { InstrumentationRegistry.getArguments() }
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private val attempt by lazy { (args.getString("attempt") ?: System.currentTimeMillis().toString()).replace(Regex("[^A-Za-z0-9_-]"), "_") }
    private val steps = mutableListOf<JsonObject>()
    private fun arg(name: String): String = requireNotNull(args.getString(name)) { "Missing QA argument: $name" }
    private fun text(resource: Int) = compose.activity.getString(resource)
    private fun tag(value: String) = compose.onNodeWithTag(value)
    private fun label(en: String, zh: String) = if (compose.activity.resources.configuration.locales[0].language == "zh") zh else en
    private fun record(step: String) { steps += buildJsonObject { put("step", step); put("result", "passed") } }
    private fun phase(value: String) {
        assertEquals("Select this method with its matching phase argument", value, arg("phase"))
        assertTrue("The APK needs a build-time platform URL", BuildConfig.DEFAULT_SERVER_URL.isNotBlank())
        args.getString("expectedVersion")?.let { assertEquals(it, BuildConfig.VERSION_NAME) }
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
        if (model.state.value.error == "session_expired") {
            compose.onNodeWithText(text(R.string.ok)).performClick()
            record("expired-prior-session-dismissed-through-native-dialog")
        }
        idle()
    }
    private fun idle() {
        compose.waitUntil(90_000) {
            !model.state.value.loading && !model.state.value.busy && !model.tenantLogin.state.value.searching &&
                model.payrollController.state.value?.loading != true && model.adjustmentController.state.value?.loading != true
        }
        assertNull("Application operation failed", model.state.value.error)
        compose.waitForIdle()
    }
    private fun waitForLogin() {
        compose.waitUntil(90_000) { (!model.state.value.loading && !model.state.value.busy && model.state.value.boot == null) || model.state.value.error != null }
        assertNull("Sign-out failed", model.state.value.error)
        compose.waitForIdle()
    }
    private fun waitForWorkspace() {
        compose.waitUntil(90_000) {
            !model.state.value.loading && !model.state.value.busy &&
                (model.state.value.boot != null || model.state.value.error != null || model.tenantLogin.state.value.passwordChangeRequired)
        }
        assertNull("Employee sign-in failed", model.state.value.error)
        assertFalse("Use an already-activated employee for this test", model.tenantLogin.state.value.passwordChangeRequired)
        idle()
        val boot = requireNotNull(model.state.value.boot) { "The real service did not return a workspace" }
        assertEquals(arg("companyId"), boot.company?.id)
        assertEquals(arg("companyName"), boot.company?.name)
        assertEquals(normalizedEmployeeNumber(arg("employeeNumber")), normalizedEmployeeNumber(boot.profile?.personnelCode.orEmpty()))
        tag("nav-home").assertExists()
    }
    private fun nav(destination: String) { tag("nav-$destination").performClick(); idle() }
    private fun screenshot(name: String) {
        compose.waitForIdle()
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        instrumentation.waitForIdleSync()
        val bitmap = requireNotNull(instrumentation.uiAutomation.takeScreenshot()) { "Android screenshot unavailable" }
        try {
            File(instrumentation.targetContext.getExternalFilesDir(null), "qa-tenant-$attempt-$name.png")
                .outputStream().use { assertTrue(bitmap.compress(Bitmap.CompressFormat.PNG, 100, it)) }
        } finally { bitmap.recycle() }
    }
    private fun report() {
        val value = buildJsonObject {
            put("attempt", attempt); put("phase", arg("phase")); put("version", BuildConfig.VERSION_NAME)
            put("versionCode", BuildConfig.VERSION_CODE); put("sdk", Build.VERSION.SDK_INT)
            put("locale", compose.activity.resources.configuration.locales[0].toLanguageTag())
            put("companyId", arg("companyId")); put("steps", JsonArray(steps))
            put("scope", "Real employee login and native interface actions; test credentials omitted")
        }
        File(compose.activity.getExternalFilesDir(null), "qa-tenant-$attempt.json").writeText(value.toString())
    }
    /** Check exact input labels only, never confuse a displayed personal email with an email login field. */
    private fun assertNoEmailOrAddressInput(expectedFields: Int) {
        compose.onAllNodes(hasSetTextAction() and hasText(text(R.string.email))).assertCountEquals(0)
        compose.onAllNodes(hasSetTextAction() and hasText(text(R.string.server_address))).assertCountEquals(0)
        compose.onAllNodes(hasSetTextAction()).assertCountEquals(expectedFields)
    }
    private fun fillCredential(testTag: String, value: String) {
        // Do not let an input-action exception include a credential in an assertion message.
        try { tag(testTag).assertExists().performScrollTo().performTextReplacement(value) }
        catch (_: Throwable) { throw AssertionError("Credential entry failed; sensitive action details omitted") }
    }
    private fun logout() {
        nav("profile")
        compose.onNodeWithText(text(R.string.sign_out)).performScrollTo().performClick()
        compose.onAllNodesWithText(text(R.string.sign_out)).onLast().performClick()
        waitForLogin()
    }
    private fun prepareSearch() {
        if (model.state.value.boot != null) logout()
        assertFalse("Finish or cancel an earlier initial-password flow before this test", model.tenantLogin.state.value.passwordChangeRequired)
        if (model.tenantLogin.state.value.selected != null) tag("login-change-company").performScrollTo().performClick()
        tag("login-company-search").assertExists()
        assertNoEmailOrAddressInput(1)
        screenshot("company-search")
        val query = args.getString("companyCode")?.takeIf { it.length >= 2 } ?: arg("companyName")
        tag("login-company-search").performScrollTo().performTextReplacement(query)
        compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
        assertFalse("Company discovery failed", model.tenantLogin.state.value.searchFailed)
        assertTrue("The real discovery response omitted the requested company", model.tenantLogin.state.value.companies.any { it.id == arg("companyId") && it.name == arg("companyName") })
        tag("login-company-${arg("companyId")}").performScrollTo().performClick()
        tag("login-selected-company").assertTextEquals(arg("companyName"))
        tag("login-company-search").assertDoesNotExist()
        assertNoEmailOrAddressInput(2)
        record("searched-and-selected-real-company")
        screenshot("employee-number-login")
    }
    private fun enterLogin(password: String) {
        fillCredential("login-employee-number", arg("employeeNumber"))
        fillCredential("login-password", password)
        // Keyboard Done submits the same production handler as the visible button.
        try { tag("login-password").performImeAction() }
        catch (_: Throwable) { throw AssertionError("Sign-in action failed; sensitive field details omitted") }
    }
    private fun assertCredentialBlank(testTag: String) {
        val empty = try { tag(testTag).fetchSemanticsNode().config[SemanticsProperties.EditableText].text.isEmpty() }
        catch (_: Throwable) { throw AssertionError("Credential field inspection failed; sensitive details omitted") }
        assertTrue("A credential from the cancelled password-change challenge was retained", empty)
    }
    private fun assertRememberedCompany() {
        assertEquals(arg("companyId"), model.tenantLogin.state.value.selected?.id)
        tag("login-selected-company").assertTextEquals(arg("companyName"))
        tag("login-company-search").assertDoesNotExist()
        tag("login-employee-number").assertExists()
        val prefs = compose.activity.getSharedPreferences("workpass_company_hint", Context.MODE_PRIVATE)
        assertEquals(arg("companyId"), prefs.getString("id", null))
        assertEquals(arg("companyName"), prefs.getString("name", null))
        assertNoEmailOrAddressInput(2)
    }
    @Suppress("DEPRECATION")
    private fun chooseAppearance(mode: String, captureDialog: Boolean = false) {
        tag("appearance-settings").performScrollTo().performClick()
        tag("appearance-option-$mode").performClick().assertIsSelected()
        compose.waitUntil(10_000) { compose.activity.getSharedPreferences("workpass_appearance", Context.MODE_PRIVATE).getString("theme_mode", null) == mode }
        val systemDark = (compose.activity.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
        val expectedDark = mode == "dark" || (mode == "system" && systemDark)
        compose.waitUntil(10_000) {
            val lightIcons = compose.runOnIdle { compose.activity.window.decorView.systemUiVisibility and View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR != 0 }
            lightIcons != expectedDark
        }
        if (captureDialog) screenshot("appearance-$mode-dialog")
        tag("appearance-done").performClick()
        record("appearance-$mode-selected-and-system-bars-matched")
    }
    private fun inspectCompanyAccountEntry() {
        nav("profile")
        tag("company-account-settings").performScrollTo().performClick()
        tag("company-join-other").assertExists()
        compose.onAllNodesWithText(arg("companyName")).onLast().assertExists()
        screenshot("company-accounts")
        compose.onNodeWithText(text(R.string.cancel)).performClick()
        assertEquals(arg("companyId"), model.state.value.boot?.company?.id)
        record("profile-company-management-entry-and-cancel")
    }

    @Test fun liveCompanyEmployeeLoginThemeAndRememberedCompany() {
        phase("standard")
        prepareSearch(); enterLogin(arg("password")); waitForWorkspace()
        record("employee-number-authenticated-with-real-service")
        screenshot("home")
        inspectCompanyAccountEntry()
        for (mode in listOf("light", "dark", "system")) {
            chooseAppearance(mode, captureDialog = true)
            nav("home"); tag("home-list").performScrollToIndex(0); screenshot("home-$mode")
            nav("profile"); screenshot("profile-$mode")
        }
        logout(); assertRememberedCompany(); screenshot("remembered-company-after-sign-out")
        assertNull((compose.activity.application as WorkPassApplication).sessionStore.get("company"))
        record("sign-out-retains-company-hint-without-workspace-session")
        compose.activityRule.scenario.recreate(); waitForLogin(); assertRememberedCompany()
        tag("appearance-settings").performScrollTo().performClick()
        tag("appearance-option-system").assertIsSelected(); tag("appearance-done").performClick()
        record("company-hint-and-theme-survive-activity-recreation")
        enterLogin(arg("password")); waitForWorkspace(); record("remembered-company-sign-in-without-search")
        logout(); assertRememberedCompany(); report()
    }

    @Test fun firstPasswordChangeThenEmployeeLogin() {
        phase("firstPasswordChange")
        prepareSearch(); enterLogin(arg("initialPassword"))
        compose.waitUntil(90_000) { model.tenantLogin.state.value.passwordChangeRequired || model.state.value.error != null }
        idle(); assertTrue(model.tenantLogin.state.value.passwordChangeRequired); assertNull(model.state.value.boot)
        tag("nav-home").assertDoesNotExist(); tag("login-change-company").assertDoesNotExist()
        assertNoEmailOrAddressInput(3); tag("login-change-password").assertIsNotEnabled()
        screenshot("first-password-required"); record("initial-credential-requires-password-change-before-workspace")
        fillCredential("login-new-password", arg("newPassword"))
        fillCredential("login-confirm-password", arg("newPassword"))
        try { compose.onNodeWithText(text(R.string.sign_out)).performScrollTo().performClick() }
        catch (_: Throwable) { throw AssertionError("Challenge cancellation failed; sensitive field details omitted") }
        waitForLogin(); assertFalse(model.tenantLogin.state.value.passwordChangeRequired)
        assertEquals(arg("companyId"), model.tenantLogin.state.value.selected?.id)
        enterLogin(arg("initialPassword"))
        compose.waitUntil(90_000) { model.tenantLogin.state.value.passwordChangeRequired || model.state.value.error != null }
        idle(); assertTrue(model.tenantLogin.state.value.passwordChangeRequired); assertNull(model.state.value.boot)
        assertCredentialBlank("login-new-password"); assertCredentialBlank("login-confirm-password")
        record("cancelled-password-challenge-clears-new-and-confirm-values")
        screenshot("first-password-fields-cleared-on-reentry")
        fillCredential("login-current-password", arg("initialPassword"))
        fillCredential("login-new-password", arg("newPassword"))
        fillCredential("login-confirm-password", arg("newPassword"))
        try { tag("login-change-password").performScrollTo().performClick() }
        catch (_: Throwable) { throw AssertionError("Password-change action failed; sensitive field details omitted") }
        waitForWorkspace(); record("first-password-change-completed-with-real-service"); screenshot("first-password-home")
        logout(); assertRememberedCompany(); enterLogin(arg("newPassword")); waitForWorkspace()
        record("new-password-authenticates-after-sign-out")
        logout(); assertRememberedCompany(); report()
    }

    @Test fun liveJoinOtherCompanyReturnsToSearch() {
        phase("joinOtherCompany")
        prepareSearch(); enterLogin(arg("password")); waitForWorkspace()
        nav("profile")
        tag("company-account-settings").performScrollTo().performClick()
        tag("company-join-other").performClick()
        compose.onNodeWithText(text(R.string.join_company_confirm)).assertIsDisplayed()
        compose.onNodeWithText(text(R.string.cancel)).performClick()
        assertEquals(arg("companyId"), model.state.value.boot?.company?.id)
        record("join-other-company-cancel-retains-authenticated-workspace")
        tag("company-account-settings").performScrollTo().performClick()
        tag("company-join-other").performClick()
        screenshot("join-other-company-confirmation")
        compose.onNodeWithText(text(R.string.join_other_company)).performClick()
        waitForLogin()
        assertNull(model.state.value.boot)
        assertNull(model.tenantLogin.state.value.selected)
        assertNull((compose.activity.application as WorkPassApplication).sessionStore.get("company"))
        tag("login-company-search").assertExists()
        tag("login-selected-company").assertDoesNotExist()
        assertNoEmailOrAddressInput(1)
        record("join-other-company-confirms-sign-out-and-clears-company-selection")
        screenshot("join-other-company-search")
        prepareSearch(); enterLogin(arg("password")); waitForWorkspace()
        record("company-search-allows-authorized-company-sign-in-again")
        screenshot("join-other-company-rejoined-home")
        logout(); assertRememberedCompany(); report()
    }

    private fun selectPayrollMonth(month: String) {
        val current = requireNotNull(model.payrollController.state.value).month
        if (current == month) return
        tag("payroll-list").performScrollToNode(hasText(current)); compose.onNodeWithText(current).performClick()
        val date = YearMonth.parse(month).atDay(1)
        onView(isAssignableFrom(DatePicker::class.java)).perform(object : ViewAction {
            override fun getDescription() = "Select payroll display month"
            override fun getConstraints(): Matcher<View> = isAssignableFrom(DatePicker::class.java)
            override fun perform(controller: UiController, view: View) {
                (view as DatePicker).updateDate(date.year, date.monthValue - 1, date.dayOfMonth)
                controller.loopMainThreadUntilIdle()
            }
        })
        onView(withId(android.R.id.button1)).perform(click()); idle()
        assertEquals(month, model.payrollController.state.value?.month)
    }
    @Test fun liveDensePayrollAndLeaveDisclosures() {
        phase("densePages")
        prepareSearch(); enterLogin(arg("password")); waitForWorkspace()
        for (mode in listOf("light", "dark")) {
            nav("profile"); chooseAppearance(mode)
            nav("payroll"); selectPayrollMonth(arg("payrollMonth"))
            assertNull(model.payrollController.state.value?.error)
            val payrollId = arg("payrollId")
            assertTrue("Fixture payroll must be on the selected result page", model.payrollController.state.value?.records?.items.orEmpty().any { it.id == payrollId && it.canOpenRecord })
            tag("payroll-list").performScrollToNode(hasTestTag("payroll-open-$payrollId")); tag("payroll-open-$payrollId").performClick(); idle()
            assertEquals(payrollId, model.payrollController.state.value?.detail?.id)
            screenshot("payroll-$mode-summary")
            val coverage = label("Payroll record and coverage", "工资记录与覆盖期间")
            tag("payroll-detail").performScrollToNode(hasText(coverage)); compose.onNodeWithText(coverage).performClick()
            compose.onNodeWithText(label("Timezone", "时区")).performScrollTo().assertIsDisplayed()
            screenshot("payroll-$mode-expanded"); record("payroll-$mode-summary-and-expanded-record")
            nav("leave"); tag("leave-tab-balances").performClick(); idle()
            val balanceId = args.getString("leavePolicyId") ?: model.state.value.leaveBalances?.items?.firstOrNull()?.policyId
            requireNotNull(balanceId) { "Dense-page fixture needs a real managed leave balance" }
            val cardTag = "leave-balance-$balanceId"
            compose.onNode(hasScrollToIndexAction()).performScrollToNode(hasTestTag(cardTag))
            tag(cardTag).assertExists(); screenshot("leave-$mode-balance")
            val breakdown = hasText(label("Balance breakdown", "额度构成")) and hasAnyAncestor(hasTestTag(cardTag))
            compose.onNode(breakdown).performScrollTo().performClick()
            compose.onNode(hasText(text(R.string.leave_balance_grant)) and hasAnyAncestor(hasTestTag(cardTag))).performScrollTo().assertIsDisplayed()
            screenshot("leave-$mode-expanded"); record("leave-$mode-balance-and-expanded-breakdown")
        }
        nav("profile"); chooseAppearance("system"); logout(); report()
    }
}
