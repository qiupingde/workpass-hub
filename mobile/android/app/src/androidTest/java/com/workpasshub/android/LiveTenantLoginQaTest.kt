package com.workpasshub.android

import android.Manifest
import android.app.LocaleManager
import android.content.Context
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Bitmap
import android.os.Build
import android.os.LocaleList
import android.os.Process
import android.os.SystemClock
import android.view.View
import android.view.ViewTreeObserver
import android.widget.DatePicker
import android.widget.TimePicker
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModelProvider
import androidx.test.espresso.Espresso.onView
import androidx.test.espresso.UiController
import androidx.test.espresso.ViewAction
import androidx.test.espresso.action.ViewActions.click
import androidx.test.espresso.matcher.ViewMatchers.*
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.workpasshub.android.data.normalizedEmployeeNumber
import com.workpasshub.android.data.ApiException
import com.workpasshub.android.data.Bootstrap
import com.workpasshub.android.data.WorkPassApi
import com.workpasshub.android.data.LeaveBalances
import com.workpasshub.android.data.LeaveRequest
import com.workpasshub.android.data.payroll.PayrollDetail
import com.workpasshub.android.data.attendance.toAttendanceLocation
import com.workpasshub.android.i18n.AppLanguage
import com.workpasshub.android.i18n.AppLanguageManager
import com.workpasshub.android.i18n.AppLanguageRuntime
import com.workpasshub.android.ui.*
import kotlinx.serialization.json.*
import kotlinx.coroutines.runBlocking
import org.hamcrest.Matcher
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.time.YearMonth
import java.time.LocalDate
import java.time.temporal.ChronoUnit
import java.util.Locale
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** Real tenant sign-in and native clicks only. No email login, mocked API, or injected UI state. */
@RunWith(AndroidJUnit4::class)
class LiveTenantLoginQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val args by lazy { InstrumentationRegistry.getArguments() }
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private val attempt by lazy { (args.getString("attempt") ?: System.currentTimeMillis().toString()).replace(Regex("[^A-Za-z0-9_-]"), "_") }
    private val steps = mutableListOf<JsonObject>()
    private var captureLocale: String? = null
    private data class SavedAppearance(val present: Boolean, val value: String?)
    private var originalAppearance: SavedAppearance? = null
    private val appearancePreferences get() = InstrumentationRegistry.getInstrumentation().targetContext
        .getSharedPreferences(ThemePreferences.FILE_NAME, Context.MODE_PRIVATE)
    private data class SavedLanguage(val present: Boolean, val value: String?, val platformTags: String?)
    private var originalLanguage: SavedLanguage? = null
    private val singleSessionMatrixPhase get() = args.getString("singleSessionMatrix") == "true" &&
        args.getString("phase") in setOf("languages", "languagesRestart", "languagesCleanup")
    private val matrixCheckpoint get() = LanguageMatrixCheckpoint(InstrumentationRegistry.getInstrumentation().targetContext)
    private val languagePreferences get() = InstrumentationRegistry.getInstrumentation().targetContext
        .getSharedPreferences(AppLanguageManager.PREFERENCES, Context.MODE_PRIVATE)

    @Before fun rememberOriginalLanguage() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        instrumentation.runOnMainSync {
            val preferences = languagePreferences
            val platformTags = if (Build.VERSION.SDK_INT >= 33) {
                instrumentation.targetContext.getSystemService(LocaleManager::class.java).applicationLocales.toLanguageTags()
            } else null
            originalLanguage = SavedLanguage(preferences.contains(AppLanguageManager.SELECTION),
                preferences.getString(AppLanguageManager.SELECTION, null), platformTags)
        }
    }

    @After fun restoreOriginalLanguage() {
        if (singleSessionMatrixPhase) return // The host's owned cleanup restores the cross-process checkpoint.
        val original = originalLanguage ?: return
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val app = instrumentation.targetContext.applicationContext as WorkPassApplication
        val preferences = languagePreferences
        fun commitOriginalPreference(): Boolean {
            val edit = preferences.edit()
            if (original.present) edit.putString(AppLanguageManager.SELECTION, original.value)
            else edit.remove(AppLanguageManager.SELECTION)
            return edit.commit()
        }
        try {
            instrumentation.runOnMainSync {
                if (Build.VERSION.SDK_INT >= 33) {
                    app.getSystemService(LocaleManager::class.java).applicationLocales =
                        LocaleList.forLanguageTags(requireNotNull(original.platformTags))
                } else {
                    assertTrue("Original language preference must be restored durably", commitOriginalPreference())
                }
                app.languages.refresh()
            }
            instrumentation.waitForIdleSync()
            compose.waitForIdle()
        } finally {
            var restored = false
            instrumentation.runOnMainSync {
                // API 33+ refresh canonicalizes the stored tag. Restore its exact raw value only
                // after platform/lifecycle refresh, including an originally absent key.
                try { app.languages.refresh() }
                finally { restored = commitOriginalPreference() }
            }
            assertTrue("Original language preference must be restored durably", restored)
            assertEquals("Language preference presence changed", original.present, preferences.contains(AppLanguageManager.SELECTION))
            assertEquals("Language preference value changed", original.value, preferences.getString(AppLanguageManager.SELECTION, null))
            if (Build.VERSION.SDK_INT >= 33) {
                assertEquals("Platform app locale tags changed", original.platformTags,
                    app.getSystemService(LocaleManager::class.java).applicationLocales.toLanguageTags())
            }
        }
    }

    @Before fun rememberOriginalAppearance() {
        val preferences = appearancePreferences
        originalAppearance = SavedAppearance(preferences.contains(ThemePreferences.MODE_KEY), preferences.getString(ThemePreferences.MODE_KEY, null))
    }

    @After fun restoreOriginalAppearance() {
        if (singleSessionMatrixPhase) return
        val original = originalAppearance ?: return
        val preferences = appearancePreferences
        // Cleanup must not depend on reaching Profile, a successful sign-out, or a live Activity.
        // An absent preference is restored by removing the key, never by materializing "system".
        var restored = false
        InstrumentationRegistry.getInstrumentation().runOnMainSync {
            val edit = preferences.edit()
            if (original.present) edit.putString(ThemePreferences.MODE_KEY, original.value)
            else edit.remove(ThemePreferences.MODE_KEY)
            restored = edit.commit()
        }
        assertTrue("Original appearance preference must be restored durably", restored)
        assertEquals("Appearance preference presence changed", original.present, preferences.contains(ThemePreferences.MODE_KEY))
        assertEquals("Appearance preference value changed", original.value, preferences.getString(ThemePreferences.MODE_KEY, null))
    }

    private fun arg(name: String): String = requireNotNull(args.getString(name)) { "Missing QA argument: $name" }
    private fun text(resource: Int) = compose.activity.getString(resource)
    private fun tag(value: String) = compose.onNodeWithTag(value)
    private var languageOpenSequence = 0
    private fun languageOpenSnapshot(stage: String, language: AppLanguage): JsonObject {
        val state = runCatching { compose.runOnIdle {
            val activity = compose.activity
            val config = activity.resources.configuration
            buildJsonObject {
                put("activityIdentity", System.identityHashCode(activity))
                put("lifecycle", activity.lifecycle.currentState.name)
                put("windowFocused", activity.window.decorView.hasWindowFocus())
                put("finishing", activity.isFinishing); put("destroyed", activity.isDestroyed)
                put("widthDp", config.screenWidthDp); put("heightDp", config.screenHeightDp)
                put("densityDpi", config.densityDpi); put("fontScale", config.fontScale)
                put("language", config.locales[0].language.takeIf { tag -> AppLanguage.entries.any { it.tag == tag } } ?: "unsupported")
                put("operationsComplete", operationsComplete()); put("workspacePresent", model.state.value.boot != null)
                put("errorPresent", model.state.value.error != null)
                put("passwordChangeRequired", model.tenantLogin.state.value.passwordChangeRequired)
            }
        } }.getOrNull()
        return buildJsonObject {
            put("stage", stage); put("activity", state ?: JsonNull)
            // Only fixed test tags and geometry are allowed here; never dump text, fields, or the tree.
            val markers = listOf("language-settings", "language-apply", "language-cancel", "language-option-${language.tag}",
                "nav-home", "login-company-search", "login-employee-number")
            put("tagCounts", buildJsonObject { markers.forEach { marker ->
                put(marker, runCatching { compose.onAllNodesWithTag(marker).fetchSemanticsNodes().size }.getOrDefault(-1))
            } })
            val bounds = runCatching { compose.onAllNodesWithTag("language-settings").fetchSemanticsNodes().singleOrNull()?.boundsInRoot }.getOrNull()
            put("settingsBounds", if (bounds == null) JsonNull else buildJsonArray {
                add(bounds.left); add(bounds.top); add(bounds.right); add(bounds.bottom)
            })
        }
    }
    private fun openLanguageSettings(language: AppLanguage) {
        val sequence = ++languageOpenSequence
        val diagnostics = mutableListOf<JsonObject>()
        try {
            idle()
            compose.waitUntil(10_000) { compose.runOnIdle {
                val activity = compose.activity
                activity.lifecycle.currentState == Lifecycle.State.RESUMED && !activity.isFinishing && !activity.isDestroyed &&
                    activity.window.decorView.hasWindowFocus()
            } }
            val clickActivity = compose.activity
            diagnostics += languageOpenSnapshot("ready", language)
            tag("language-settings").performScrollTo().assertIsDisplayed().assertIsEnabled()
            // Scrolling semantics can settle before the newly positioned card is drawn on API 26.
            // Await actual frames, then reacquire the target and send exactly one real click.
            awaitDrawnFrame()
            compose.waitForIdle()
            assertSame("Activity changed while preparing the language-settings click", clickActivity, compose.activity)
            diagnostics += languageOpenSnapshot("after-scroll-draw", language)
            compose.runOnIdle {
                assertEquals("Language-settings target must remain resumed", Lifecycle.State.RESUMED, clickActivity.lifecycle.currentState)
                assertTrue("Language-settings target lost window focus before click", clickActivity.window.decorView.hasWindowFocus())
            }
            tag("language-settings").assertIsDisplayed().assertIsEnabled().performClick()
            diagnostics += languageOpenSnapshot("after-click", language)
            compose.waitUntil(10_000) {
                compose.onAllNodesWithTag("language-apply").fetchSemanticsNodes().isNotEmpty() &&
                    compose.onAllNodesWithTag("language-option-${language.tag}").fetchSemanticsNodes().isNotEmpty()
            }
        } catch (failure: Throwable) {
            diagnostics += languageOpenSnapshot("failure", language)
            val report = buildJsonObject {
                put("phase", "language-dialog-open"); put("requestedLanguage", language.tag)
                put("sequence", sequence); put("failureType", failure.javaClass.simpleName)
                put("snapshots", JsonArray(diagnostics))
            }
            val diagnosticFailure = runCatching {
                File(InstrumentationRegistry.getInstrumentation().targetContext.getExternalFilesDir(null),
                    "qa-tenant-$attempt-language-open-$sequence-${language.tag}.json").writeText(report.toString())
            }.exceptionOrNull()
            if (diagnosticFailure != null) failure.addSuppressed(AssertionError("Safe language-dialog diagnostic file could not be written"))
            throw failure
        }
    }
    private fun chooseLanguage(language: AppLanguage) {
        openLanguageSettings(language)
        tag("language-option-${language.tag}").performScrollTo().performClick().assertIsSelected()
        tag("language-apply").performClick()
        compose.waitUntil(20_000) {
            runCatching { compose.activity.resources.configuration.locales[0].language == language.tag }.getOrDefault(false)
        }
        idle()
    }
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
    private fun operationsComplete() =
        !model.state.value.loading && !model.state.value.busy && !model.tenantLogin.state.value.searching &&
            model.payrollController.state.value?.loading != true && model.adjustmentController.state.value?.loading != true &&
            model.attendanceController.state.value?.loading != true

    private fun idle() {
        compose.waitUntil(90_000) { operationsComplete() }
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
    private val indeterminateProgress = SemanticsMatcher.expectValue(
        SemanticsProperties.ProgressBarRangeInfo, ProgressBarRangeInfo.Indeterminate,
    )
    private fun captureReady(content: SemanticsMatcher?): Boolean {
        if (!operationsComplete()) return false
        // Flow completion can precede lifecycle collection and the removal of the loading UI.
        if (compose.onAllNodes(indeterminateProgress, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()) return false
        return content == null || runCatching { compose.onNode(content).assertIsDisplayed(); true }.getOrDefault(false)
    }
    private fun awaitDrawnFrame() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val drawn = CountDownLatch(1)
        lateinit var decor: View
        lateinit var observer: ViewTreeObserver
        lateinit var listener: ViewTreeObserver.OnDrawListener
        instrumentation.runOnMainSync {
            decor = compose.activity.window.decorView
            observer = decor.viewTreeObserver
            var receivedDraw = false
            listener = ViewTreeObserver.OnDrawListener {
                if (!receivedDraw) {
                    receivedDraw = true
                    // Main-loop idleness alone does not mean the new pixels reached the surface.
                    // Wait for a real draw, then two display frames (also supported on API 26).
                    decor.postOnAnimation { decor.postOnAnimation { drawn.countDown() } }
                }
            }
            observer.addOnDrawListener(listener)
            decor.invalidate()
        }
        try { assertTrue("Screen did not draw before capture", drawn.await(10, TimeUnit.SECONDS)) }
        finally { instrumentation.runOnMainSync { if (observer.isAlive) observer.removeOnDrawListener(listener) } }
        instrumentation.waitForIdleSync()
    }
    private fun screenshot(name: String, content: SemanticsMatcher? = null) {
        compose.waitUntil(90_000) { captureReady(content) }
        compose.waitForIdle()
        awaitDrawnFrame()
        assertTrue("Screen changed or resumed loading before capture: $name", captureReady(content))
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val bitmap = requireNotNull(instrumentation.uiAutomation.takeScreenshot()) { "Android screenshot unavailable" }
        try {
            assertTrue("Screen changed or resumed loading during capture: $name", captureReady(content))
            val localizedName = captureLocale?.let { "$it-$name" } ?: name
            File(instrumentation.targetContext.getExternalFilesDir(null), "qa-tenant-$attempt-$localizedName.png")
                .outputStream().use { assertTrue(bitmap.compress(Bitmap.CompressFormat.PNG, 100, it)) }
        } finally { bitmap.recycle() }
    }
    private fun report() {
        val value = buildJsonObject {
            put("attempt", attempt); put("phase", arg("phase")); put("version", BuildConfig.VERSION_NAME)
            put("versionCode", BuildConfig.VERSION_CODE); put("sdk", Build.VERSION.SDK_INT)
            put("locale", compose.activity.resources.configuration.locales[0].toLanguageTag())
            put("widthDp", compose.activity.resources.configuration.screenWidthDp)
            put("fontScale", compose.activity.resources.configuration.fontScale)
            if (arg("phase") !in setOf("nearby", "leavePreview") && !singleSessionMatrixPhase) put("companyId", arg("companyId"))
            put("steps", JsonArray(steps))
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
    private fun enterLogin(password: String, onSubmit: (() -> Unit)? = null) {
        fillCredential("login-employee-number", arg("employeeNumber"))
        fillCredential("login-password", password)
        // Keyboard Done submits the same production handler as the visible button.
        try { onSubmit?.invoke(); tag("login-password").performImeAction() }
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

    /** Read-only business pages with a real activated employee; each language signs in and out. */
    @Test fun liveEightLanguageEmployeePages() {
        if (singleSessionMatrixPhase) liveSingleSessionLanguageMatrix()
        else liveVisualPages(AppLanguage.entries.filter { it != AppLanguage.SYSTEM }, "languages")
    }

    /** Current tenant/employee login; English/Chinese visual evidence only, no business writes. */
    @Test fun liveEnglishChineseVisualPages() {
        liveVisualPages(listOf(AppLanguage.ENGLISH, AppLanguage.CHINESE), "visual")
    }

    /** Dedicated synthetic employee only: real foreground discovery, stopping before Continue. */
    @Test fun liveNearbySiteDiscoveryReadOnly() {
        var stage = "validate-private-nearby-fixture"
        var failure: AssertionError? = null
        var ownsLogin = false
        var cleanupPassed = false
        var nativeLogout = false
        var fallbackCleanup = false
        var evidence: JsonObject? = null
        var readOnlyInvariant: (() -> Unit)? = null
        // Compose action errors can dump tagged IDs or credential fields. Retain only our fixed
        // stage and exception type, never the original message, cause, node tree, or fixture values.
        fun sanitized(error: Throwable, at: String) = AssertionError(
            "Nearby read-only acceptance failed at $at (${error.javaClass.simpleName}); private details omitted",
        )
        fun step(name: String, action: () -> Unit) { stage = name; action() }
        try {
            val siteIds = listOf(arg("nearbySiteA"), arg("nearbySiteB"))
            val personId = arg("personId")
            val recommendedId = arg("nearbyRecommendedSiteId")
            val expectedMode = arg("nearbyMode")
            val expectedMock = arg("nearbyExpectedMockReported").toBooleanStrict()
            val maxAccuracy = arg("nearbyMaxAccuracyMeters").toDouble()
            val maxAge = arg("nearbyMaxAgeMillis").toLong()
            assertTrue(siteIds.all { it.isNotBlank() } && siteIds.distinct().size == 2 && personId.isNotBlank())
            assertTrue(recommendedId == siteIds.first() && expectedMode == "selected" && !expectedMock)
            assertTrue(maxAccuracy.isFinite() && maxAccuracy > 0 && maxAccuracy <= 20 && maxAge in 1..30_000L)
            step("require-logged-out-start-and-pregranted-foreground-location") {
                phase("nearby")
                assertTrue(model.state.value.boot == null && !model.tenantLogin.state.value.passwordChangeRequired)
                assertTrue(appSessionAbsent())
                val context = InstrumentationRegistry.getInstrumentation().targetContext
                for (permission in listOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)) {
                    assertTrue(ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED)
                }
            }
            val app = compose.activity.application as WorkPassApplication
            val cameraGrant = ContextCompat.checkSelfPermission(app, Manifest.permission.CAMERA)
            step("real-company-search-and-employee-sign-in") {
                prepareSearch()
                enterLogin(arg("password")) { ownsLogin = true }
                waitForWorkspace()
            }
            step("require-dedicated-person-self-clock-active-face-and-recognition") {
                val state = model.state.value
                assertTrue(state.boot?.membership?.personId == personId && state.boot?.profile?.id == personId)
                assertTrue(state.boot?.permissions?.contains("self.clock") == true)
                assertTrue(state.face?.capabilities?.configured == true && state.face?.capabilities?.recognitionReady == true)
                assertTrue(state.face?.profile?.status == "active")
                assertTrue(state.attendanceConfiguration != null && state.attendanceConfiguration?.personId == personId)
            }
            val identity = requireNotNull(app.attendanceRuntime.coordinator.current()).identity
            val outboxBefore = app.attendanceRuntime.outbox.list(identity).size
            val outboxRevision = app.attendanceRuntime.outbox.revision.value
            fun assertNoCaptureOrWrites() {
                val state = model.state.value
                assertTrue(state.faceSession == null && state.photo == null && !state.faceSubmitting)
                assertTrue(state.face?.clock?.openSession == null && state.attendanceConfiguration?.openClock == null)
                assertTrue(app.attendanceRuntime.outbox.list(identity).size == outboxBefore)
                assertTrue(app.attendanceRuntime.outbox.revision.value == outboxRevision)
                assertTrue(ContextCompat.checkSelfPermission(app, Manifest.permission.CAMERA) == cameraGrant)
            }
            step("require-empty-dedicated-outbox-and-no-open-clock") {
                assertTrue(outboxBefore == 0)
                assertTrue(!model.state.value.faceScreen)
                assertNoCaptureOrWrites()
            }
            readOnlyInvariant = ::assertNoCaptureOrWrites
            val captureStart = SystemClock.elapsedRealtime()
            step("native-home-nearby-clock-in-click") {
                tag("home-list").performScrollToNode(hasTestTag("face-nearby-clock-in"))
                awaitDrawnFrame()
                tag("face-nearby-clock-in").assertIsDisplayed().assertIsEnabled().performClick()
            }
            step("await-real-foreground-location-and-service-discovery") {
                compose.waitUntil(90_000) {
                    val state = model.state.value
                    state.error != null || (!state.busy && !state.faceSites.loading && state.faceSites.discovery != null)
                }
                assertTrue(model.state.value.error == null)
                assertTrue(model.state.value.faceScreen && model.state.value.facePurpose == "clock_in")
                tag("face-site-picker").assertExists()
                assertNoCaptureOrWrites()
            }
            stage = "read-real-location-and-discovery-result"
            val picker = model.state.value.faceSites
            val location = requireNotNull(picker.location)
            val nullableFix = location.fix
            val discovery = requireNotNull(picker.discovery)
            val transmitted = location.toAttendanceLocation()
            // Raw coordinates, site/person identifiers and response bodies stay private. Numeric
            // quality evidence and boolean identity checks make prerequisite failures reviewable.
            evidence = buildJsonObject {
                put("status", location.status.takeIf { it in setOf("captured", "denied", "disabled", "unavailable", "timeout", "invalid") } ?: "unknown")
                put("captured", location.status == "captured"); put("precisePermission", location.permission == "precise")
                put("mockReported", nullableFix?.mock?.let(::JsonPrimitive) ?: JsonNull)
                put("expectedMockMatched", nullableFix?.mock == expectedMock)
                put("gpsProvider", nullableFix?.provider == "gps")
                put("accuracyMeters", nullableFix?.accuracyMeters?.let(::JsonPrimitive) ?: JsonNull)
                put("ageAtCaptureMillis", location.ageAtCaptureMs?.let(::JsonPrimitive) ?: JsonNull)
                put("captureAfterClick", location.eventElapsedMillis >= captureStart)
                put("personMatched", discovery.personId == personId); put("modeMatched", discovery.mode == expectedMode)
                put("siteSetMatched", discovery.items.map { it.id }.toSet() == siteIds.toSet())
                put("recommendationMatched", discovery.recommendedSiteId == recommendedId)
                put("page", discovery.page); put("pageSize", discovery.pageSize); put("total", discovery.total)
                put("reasonCodeCount", discovery.reasonCodes.size)
                put("sites", buildJsonArray { discovery.items.forEach { site -> add(buildJsonObject {
                    put("expectedRecommended", site.id == recommendedId)
                    put("distanceMeters", site.location.distanceMeters?.let(::JsonPrimitive) ?: JsonNull)
                    put("within", site.location.geometry == "within"); put("flagCount", site.location.flags.size)
                    val knownFlags = setOf("fence_not_configured", "fence_version_mismatch", "location_denied", "location_unavailable",
                        "location_not_requested", "location_coordinates_missing", "location_accuracy_missing", "location_time_missing",
                        "location_low_accuracy", "location_stale", "location_from_future", "location_mock_reported",
                        "location_boundary_uncertain", "location_outside", "capture_offline")
                    put("flags", buildJsonArray { site.location.flags.forEach { add(if (it in knownFlags) it else "unknown") } })
                    put("eligible", site.eligible); put("canSelect", site.canSelect); put("canRecommend", site.canRecommend)
                    put("identityVerified", site.location.identityVerified)
                }) } })
            }
            stage = "require-captured-foreground-fix"
            val fix = requireNotNull(nullableFix)
            step("require-real-fresh-accurate-nonmock-foreground-evidence") {
                assertTrue(location.status == "captured" && location.permission == "precise")
                assertTrue(location.eventElapsedMillis >= captureStart && location.collectedAt > 0)
                assertTrue(fix.latitude.isFinite() && fix.latitude in -90.0..90.0 && fix.longitude.isFinite() && fix.longitude in -180.0..180.0)
                assertTrue(fix.provider.isNotBlank() && fix.mock == expectedMock)
                assertTrue(fix.accuracyMeters?.let { it.isFinite() && it in 0.0..maxAccuracy } == true)
                assertTrue(location.ageAtCaptureMs?.let { it in 0..maxAge && it == location.eventElapsedMillis - fix.fixElapsedMillis } == true)
                assertTrue(fix.locationTime > 0 && fix.locationTime <= location.collectedAt + 5_000)
                assertTrue(transmitted.status == "available" && transmitted.mockReported == fix.mock)
                assertTrue(transmitted.latitude == fix.latitude && transmitted.longitude == fix.longitude &&
                    transmitted.accuracyMeters == fix.accuracyMeters && transmitted.capturedAt == fix.locationTime &&
                    transmitted.ageAtCaptureMs == location.ageAtCaptureMs)
            }
            step("require-real-selected-site-page-and-nearest-recommendation") {
                assertTrue(discovery.personId == personId && discovery.mode == expectedMode)
                assertTrue(discovery.page == 1 && discovery.pageSize == 50 && discovery.total == 2 && discovery.items.size == 2)
                assertTrue(discovery.version >= 0 && discovery.serverNow > 0 && discovery.reasonCodes.isEmpty())
                assertTrue(discovery.items.map { it.id }.toSet() == siteIds.toSet())
                assertTrue(discovery.items.all { it.eligible && it.canRecommend && it.canSelect && it.location.flags.isEmpty() && !it.location.identityVerified })
                assertTrue(discovery.items.all { it.location.accuracyMeters == fix.accuracyMeters })
                assertTrue(discovery.recommendedSiteId == recommendedId && discovery.items.first().id == recommendedId)
                assertTrue(discovery.items.zipWithNext().all { (a, b) -> requireNotNull(a.location.distanceMeters) <= requireNotNull(b.location.distanceMeters) })
                assertTrue(picker.selectedId == recommendedId && picker.canContinue)
                assertNoCaptureOrWrites()
            }
            step("native-recommended-radio-and-screenshot") {
                tag("face-site-$recommendedId").performScrollTo().assertIsDisplayed().assertIsSelected()
                screenshot("nearby-recommended", hasTestTag("face-site-$recommendedId"))
            }
            val otherId = siteIds.single { it != recommendedId }
            step("native-other-radio-click-and-screenshot-without-continue") {
                tag("face-site-$otherId").performScrollTo().assertIsDisplayed().assertIsEnabled()
                awaitDrawnFrame()
                tag("face-site-$otherId").performClick().assertIsSelected()
                tag("face-site-$recommendedId").assertIsNotSelected()
                assertTrue(model.state.value.faceSites.selectedId == otherId && model.state.value.faceSites.canContinue)
                tag("face-site-continue").assertIsEnabled() // Never click this session-creating action.
                screenshot("nearby-other-selected", hasTestTag("face-site-$otherId"))
                assertNoCaptureOrWrites()
            }
            step("native-back-closes-discovery-without-capture-or-writes") {
                compose.onNodeWithContentDescription(text(R.string.back)).assertIsDisplayed().performClick()
                compose.waitUntil(10_000) { !model.state.value.faceScreen }
                assertNoCaptureOrWrites()
                assertTrue(model.state.value.facePurpose == null && model.state.value.faceSites.discovery == null)
            }
            record("real-foreground-location-and-nearest-site-discovery-without-face-session")
            record("native-radio-selection-and-back-without-attendance-or-outbox-write")
        } catch (error: Throwable) {
            failure = sanitized(error, stage)
        } finally {
            try {
                if (ownsLogin) {
                    compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
                    if (model.state.value.error != null) compose.onNodeWithText(text(R.string.ok)).performClick()
                    if (model.state.value.faceScreen) {
                        compose.onNodeWithContentDescription(text(R.string.back)).performClick()
                        compose.waitUntil(10_000) { !model.state.value.faceScreen }
                    }
                    if (model.state.value.boot != null) { logout(); nativeLogout = true }
                    else if (model.tenantLogin.state.value.passwordChangeRequired) {
                        compose.onNodeWithText(text(R.string.sign_out)).performScrollTo().performClick()
                        waitForLogin()
                        nativeLogout = true
                    } else if (failure != null && !appSessionAbsent()) {
                        // Sign-in can authenticate before bootstrap fails, leaving no native
                        // logout control. Revoke only this owned failed attempt via production
                        // signOut; never clear data or turn successful cleanup into acceptance.
                        fallbackCleanup = true
                        compose.runOnIdle { model.signOut() }
                        waitForLogin()
                    }
                    assertTrue(model.state.value.boot == null && !model.state.value.faceScreen)
                    assertTrue(model.state.value.faceSession == null && model.state.value.photo == null)
                    assertTrue(appSessionAbsent())
                    readOnlyInvariant?.invoke()
                    if (failure == null) assertTrue(nativeLogout && !fallbackCleanup)
                    if (nativeLogout) record("native-sign-out-after-read-only-nearby-discovery")
                }
                cleanupPassed = true
            } catch (error: Throwable) {
                val cleanupFailure = sanitized(error, "native-close-and-sign-out-cleanup")
                failure?.addSuppressed(cleanupFailure) ?: run { failure = cleanupFailure }
            }
            try {
                val result = buildJsonObject {
                    put("phase", "nearby"); put("passed", failure == null); put("cleanupPassed", cleanupPassed)
                    put("nativeLogout", nativeLogout); put("fallbackCleanup", fallbackCleanup)
                    put("lastStage", stage); put("evidence", evidence ?: JsonNull)
                    put("scope", "Real foreground location and site discovery only; no Continue, face session, camera, verify or business submission")
                }
                File(InstrumentationRegistry.getInstrumentation().targetContext.getExternalFilesDir(null),
                    "qa-tenant-$attempt-nearby-evidence.json").writeText(result.toString())
                if (failure == null) report()
            } catch (error: Throwable) {
                val reportFailure = sanitized(error, "safe-nearby-evidence-write")
                failure?.addSuppressed(reportFailure) ?: run { failure = reportFailure }
            }
        }
        failure?.let { throw it }
    }

    private fun appSessionAbsent(): Boolean {
        val app = compose.activity.application as WorkPassApplication
        return app.sessionStore.get("company") == null &&
            !WorkPassApi(app.sessionStore, BuildConfig.DEFAULT_SERVER_URL, BuildConfig.DEBUG).hasStoredCookies()
    }

    private fun previewCaseText(value: JsonObject, key: String): String =
        value.getValue(key).jsonPrimitive.content.also { require(it.isNotBlank()) }

    private data class LeaveReadSnapshot(val requests: List<LeaveRequest>, val balances: List<LeaveBalances>)
    private fun leaveReadSnapshot(personId: String, years: Set<Int>, companyId: String = arg("companyId")): LeaveReadSnapshot = runBlocking {
        val app = compose.activity.application as WorkPassApplication
        val api = WorkPassApi(app.sessionStore, BuildConfig.DEFAULT_SERVER_URL, BuildConfig.DEBUG)
        val rows = mutableListOf<LeaveRequest>()
        var total: Int? = null
        // Bound the fixture size, but inspect every page rather than just the visible request list.
        for (page in 1..20) {
            val result = api.leaves(companyId, "mine", page = page, pageSize = 20)
            require(result.page == page && result.pageSize == 20 && result.total in 0..400)
            require(total == null || total == result.total)
            total = result.total
            require(result.items.all { it.personId == personId })
            rows += result.items
            if (rows.size == total) break
            require(result.items.isNotEmpty() && rows.size < requireNotNull(total))
        }
        require(rows.size == total && rows.map { it.id }.distinct().size == rows.size)
        val balances = years.sorted().map { year -> api.leaveBalances(companyId, year).also {
            require(it.personId == personId && it.year == year)
        } }
        LeaveReadSnapshot(rows.sortedBy { it.id }, balances)
    }

    private fun selectLeavePreviewDate(target: String, date: LocalDate) {
        tag(target).performScrollTo().assertIsDisplayed().performClick()
        onView(isAssignableFrom(DatePicker::class.java)).perform(object : ViewAction {
            override fun getDescription() = "Select the dedicated preview date"
            override fun getConstraints(): Matcher<View> = isAssignableFrom(DatePicker::class.java)
            override fun perform(controller: UiController, view: View) {
                (view as DatePicker).updateDate(date.year, date.monthValue - 1, date.dayOfMonth)
                controller.loopMainThreadUntilIdle()
            }
        })
        onView(withId(android.R.id.button1)).perform(click()); idle()
    }

    private fun selectLeavePreviewTime(target: String, time: String) {
        if (time == "24:00") { tag("leave-end-midnight").performScrollTo().performClick(); idle(); return }
        tag(target).performScrollTo().assertIsDisplayed().performClick()
        onView(isAssignableFrom(TimePicker::class.java)).perform(object : ViewAction {
            override fun getDescription() = "Select the dedicated preview time"
            override fun getConstraints(): Matcher<View> = isAssignableFrom(TimePicker::class.java)
            override fun perform(controller: UiController, view: View) {
                (view as TimePicker).apply { hour = time.take(2).toInt(); minute = time.takeLast(2).toInt() }
                controller.loopMainThreadUntilIdle()
            }
        })
        onView(withId(android.R.id.button1)).perform(click()); idle()
    }

    /** F supplemental acceptance: real employee preview only; blank reason disables submission. */
    @Test fun liveLeaveWorkflowPreviewReadOnly() {
        var stage = "validate-private-preview-cases"
        var failure: AssertionError? = null
        var ownsLogin = false
        var fallbackCleanup = false
        var nativeSignOuts = 0
        var cleanupPassed = false
        var verifySnapshot: (() -> Unit)? = null
        val checks = mutableListOf<JsonObject>()
        val languages = (compose.activity.application as WorkPassApplication).languages
        val previousLanguage = languages.currentState().selected
        fun sanitized(error: Throwable, at: String) = AssertionError(
            "Read-only leave preview failed at $at (${error.javaClass.simpleName}); private details omitted",
        )
        fun retain(error: Throwable, at: String) {
            val safe = sanitized(error, at)
            failure?.addSuppressed(safe) ?: run { failure = safe }
        }
        fun step(name: String, action: () -> Unit) { stage = name; action() }
        fun closePreview() {
            if (model.state.value.leaveDraft != null) {
                compose.onNodeWithContentDescription(text(R.string.back)).assertIsDisplayed().performClick()
                compose.waitUntil(10_000) { model.state.value.leaveDraft == null }
            }
            assertTrue(model.state.value.leavePreview == null && model.state.value.leavePreviewFor == null)
        }
        try {
            val personId = arg("personId")
            val cases = Json.parseToJsonElement(arg("leavePreviewCases")).jsonArray.map { it.jsonObject }
            require(personId.isNotBlank() && cases.size == 2)
            require(cases.map { it.getValue("expectedFallback").jsonPrimitive.boolean }.toSet() == setOf(false, true))
            val years = cases.map { value ->
                val start = LocalDate.parse(previewCaseText(value, "startOn"))
                val end = LocalDate.parse(previewCaseText(value, "endOn"))
                require(start.year in 2000..2199 && start.year == end.year && ChronoUnit.DAYS.between(start, end) in 0..30)
                val unit = previewCaseText(value, "unit")
                require(unit in setOf("day", "half_day", "hours") && (unit == "day" || start == end))
                require(value.getValue("expectedDurationMinutes").jsonPrimitive.int > 0)
                require(value.getValue("expectedWorkflowRevision").jsonPrimitive.int > 0 && value.getValue("expectedRouteIndex").jsonPrimitive.int > 0)
                require(previewCaseText(value, "expectedMode") in setOf("all", "any"))
                val stages = value.getValue("expectedStages").jsonArray.map { it.jsonObject }
                require(stages.size in 1..10 && stages.map { previewCaseText(it, "name") }.distinct().size == stages.size)
                stages.forEachIndexed { index, expected ->
                    require(expected.getValue("index").jsonPrimitive.int == index + 1)
                    require(previewCaseText(expected, "mode") in setOf("all", "any"))
                    val ids = expected.getValue("approverUserIds").jsonArray.map { it.jsonPrimitive.content }
                    require(ids.isNotEmpty() && ids.all { it.isNotBlank() } && ids.distinct().size == ids.size)
                }
                start.year
            }.toSet()
            step("require-logged-out-dedicated-fixture") {
                phase("leavePreview")
                assertTrue(model.state.value.boot == null && appSessionAbsent() && !model.tenantLogin.state.value.passwordChangeRequired)
                args.getString("expectedWidthDp")?.toInt()?.let { assertTrue(compose.activity.resources.configuration.screenWidthDp == it) }
                args.getString("expectedFontScale")?.toFloat()?.let { assertEquals(it, compose.activity.resources.configuration.fontScale, 0.02f) }
            }
            for (language in AppLanguage.entries.filter { it != AppLanguage.SYSTEM }) {
                step("select-language-and-sign-in") {
                    chooseLanguage(language); chooseAppearance("light")
                    assertTrue(AppLanguageRuntime.currentTag() == language.tag)
                    captureLocale = "${language.tag}-light"
                    prepareSearch(); enterLogin(arg("password")) { ownsLogin = true }; waitForWorkspace()
                    assertTrue(model.state.value.boot?.membership?.personId == personId && model.state.value.boot?.profile?.id == personId)
                    assertTrue(model.state.value.leaveConfiguration?.managed == true && model.state.value.leaveConfiguration?.personId == personId)
                    assertTrue(model.entitlementController.state.value == null)
                }
                stage = "capture-requests-and-balances-before-preview"
                val before = leaveReadSnapshot(personId, years)
                verifySnapshot = {
                    val after = leaveReadSnapshot(personId, years)
                    val requestsUnchanged = before.requests == after.requests
                    val balancesUnchanged = before.balances == after.balances
                    checks += buildJsonObject { put("language", language.tag); put("requestsUnchanged", requestsUnchanged); put("balancesUnchanged", balancesUnchanged) }
                    assertTrue(requestsUnchanged && balancesUnchanged)
                }
                for (mode in listOf("light", "dark")) {
                    captureLocale = "${language.tag}-$mode"
                    if (mode == "dark") step("select-dark-theme") { nav("profile"); chooseAppearance(mode); nav("home") }
                    for ((caseIndex, value) in cases.withIndex()) {
                        val policyId = previewCaseText(value, "policyId")
                        val policyName = previewCaseText(value, "policyName")
                        val unit = previewCaseText(value, "unit")
                        val expectedStages = value.getValue("expectedStages").jsonArray.map { it.jsonObject }
                        val prefix = "leave-preview-case${caseIndex + 1}"
                        step("open-and-populate-native-leave-form") {
                            val newLeave = text(R.string.leave_new)
                            tag("home-list").performScrollToNode(hasText(newLeave)); awaitDrawnFrame()
                            compose.onNodeWithText(newLeave).assertIsDisplayed().performClick(); idle()
                            val config = requireNotNull(model.state.value.leaveConfiguration)
                            assertTrue(config.managed && config.personId == personId)
                            assertTrue(config.availablePolicies.count { it.id == policyId && it.definition.name == policyName && unit in it.definition.allowedUnits } == 1)
                            assertTrue(config.availablePolicies.count { it.definition.name == policyName } == 1)
                            tag("leave-policy").performScrollTo().performClick()
                            compose.onNode(hasText(policyName) and hasClickAction()).performScrollTo().performClick(); idle()
                            tag("leave-unit-$unit").performScrollTo().performClick()
                            selectLeavePreviewDate("leave-start", LocalDate.parse(previewCaseText(value, "startOn")))
                            if (unit == "day") selectLeavePreviewDate("leave-end", LocalDate.parse(previewCaseText(value, "endOn")))
                            if (unit == "half_day") tag("leave-half-${previewCaseText(value, "halfDay")}").performScrollTo().performClick()
                            if (unit == "hours") {
                                selectLeavePreviewTime("leave-hour-start", previewCaseText(value, "startTime"))
                                selectLeavePreviewTime("leave-hour-end", previewCaseText(value, "endTime"))
                            }
                            val draft = requireNotNull(model.state.value.leaveDraft)
                            assertTrue(draft.policyId == policyId && draft.unit == unit && draft.reason.isEmpty())
                            assertTrue(draft.startOn == previewCaseText(value, "startOn") && draft.endOn == previewCaseText(value, "endOn"))
                            if (unit == "half_day") assertTrue(draft.halfDay == previewCaseText(value, "halfDay"))
                            if (unit == "hours") assertTrue(draft.startTime == previewCaseText(value, "startTime") && draft.endTime == previewCaseText(value, "endTime"))
                            tag("leave-submit").assertIsNotEnabled()
                            tag("leave-policy").performScrollTo(); screenshot("$prefix-form", hasTestTag("leave-policy"))
                        }
                        step("native-get-preview-and-server-workflow-assertions") {
                            tag("leave-preview").performScrollTo().assertIsEnabled().performClick()
                            compose.waitUntil(90_000) { model.state.value.leavePreview != null || model.state.value.error != null }
                            idle()
                            val state = model.state.value
                            val preview = requireNotNull(state.leavePreview)
                            val match = requireNotNull(preview.workflowMatch)
                            assertTrue(state.leavePreviewFor == state.leaveDraft && state.leaveDraft?.reason?.isEmpty() == true)
                            assertTrue(preview.managed && preview.canSubmit && preview.blockers.isEmpty())
                            assertTrue(preview.policyId == policyId && preview.policyName == policyName)
                            assertTrue(preview.workflowId == previewCaseText(value, "expectedWorkflowId") && preview.workflowRevision == value.getValue("expectedWorkflowRevision").jsonPrimitive.int)
                            assertTrue(preview.durationMinutes == value.getValue("expectedDurationMinutes").jsonPrimitive.int)
                            assertTrue(match.routeIndex == value.getValue("expectedRouteIndex").jsonPrimitive.int && match.routeName == previewCaseText(value, "expectedRouteName"))
                            assertTrue(preview.routeName == match.routeName && match.fallback == value.getValue("expectedFallback").jsonPrimitive.boolean && match.mode == previewCaseText(value, "expectedMode"))
                            assertTrue(!preview.previewFingerprint.isNullOrBlank())
                            assertTrue(preview.stages.size == expectedStages.size)
                            val stageNames = preview.stages.map { it.name }
                            val otherNames = preview.stages.flatMap { it.approvers.map { approver -> approver.name } } + policyName + match.routeName
                            assertTrue(stageNames.none { it in otherNames })
                            preview.stages.zip(expectedStages).forEach { (actual, expected) ->
                                assertTrue(actual.index == expected.getValue("index").jsonPrimitive.int && actual.name == previewCaseText(expected, "name") && actual.mode == previewCaseText(expected, "mode"))
                                val actualIds = actual.approvers.map { it.userId }
                                val expectedIds = expected.getValue("approverUserIds").jsonArray.map { it.jsonPrimitive.content }
                                assertTrue(actualIds.size == expectedIds.size && actualIds.distinct().size == actualIds.size && actualIds.toSet() == expectedIds.toSet())
                            }
                            tag("leave-submit").assertIsNotEnabled()
                            tag("leave-workflow-summary").performScrollTo().assertIsDisplayed()
                            tag("leave-workflow-route").assertTextEquals(match.routeName)
                            compose.onNode(hasText(text(if (match.fallback) R.string.leave_workflow_fallback else R.string.leave_workflow_selected)) and hasAnyAncestor(hasTestTag("leave-workflow-summary"))).assertIsDisplayed()
                            screenshot("$prefix-summary", hasTestTag("leave-workflow-summary"))
                        }
                        step("expand-and-check-rendered-stage-order") {
                            val approvalPath = hasText(text(R.string.inline_approval_path_36aa2221)) and hasClickAction()
                            compose.onNode(approvalPath).performScrollTo().performClick(); compose.waitForIdle()
                            val names = expectedStages.map { previewCaseText(it, "name") }
                            val positions = names.map { compose.onNodeWithText(it).fetchSemanticsNode().positionInRoot.y }
                            assertTrue(positions.zipWithNext().all { (a, b) -> a < b })
                            for (index in expectedStages.indices) {
                                compose.onNodeWithText(names[index]).performScrollTo().assertIsDisplayed()
                                screenshot("$prefix-stage${index + 1}-heading", hasText(names[index]))
                                val actual = requireNotNull(model.state.value.leavePreview).stages[index]
                                // Resolve exact semantic identities inside the current heading interval
                                // before scrolling. Another stage cannot satisfy these assertions.
                                val startY = compose.onNodeWithText(names[index]).fetchSemanticsNode().positionInRoot.y
                                val endY = if (index < names.lastIndex) compose.onNodeWithText(names[index + 1]).fetchSemanticsNode().positionInRoot.y
                                    else compose.onNode(hasText(text(R.string.inline_daily_calculation_e82649b7)) and hasClickAction()).fetchSemanticsNode().positionInRoot.y
                                assertTrue(startY < endY)
                                fun textNodesInStage(value: String) = compose.onAllNodesWithText(value).fetchSemanticsNodes().filter {
                                    it.positionInRoot.y > startY && it.positionInRoot.y < endY
                                }.sortedBy { it.positionInRoot.y }
                                val modeNodes = textNodesInStage(text(if (actual.mode == "all") R.string.leave_step_all else R.string.leave_step_any))
                                assertTrue(modeNodes.size == 1)
                                val approverNodes = actual.approvers.groupingBy { it.name }.eachCount().mapValues { (name, count) ->
                                    textNodesInStage(name).also { assertTrue(it.size == count) }.map { it.id }.toMutableList()
                                }
                                val approverNodeIds = actual.approvers.map { approver -> approverNodes.getValue(approver.name).removeAt(0) }
                                fun captureStageNode(nodeId: Int, suffix: String) {
                                    val exactNode = SemanticsMatcher("Leave preview stage ${index + 1} $suffix") { it.id == nodeId }
                                    compose.onNode(exactNode).performScrollTo().assertIsDisplayed()
                                    // Each tall-stage detail has its own visible capture, paired with
                                    // the heading image by the same case/stage filename prefix.
                                    screenshot("$prefix-stage${index + 1}-$suffix", exactNode)
                                }
                                captureStageNode(modeNodes.single().id, "mode")
                                approverNodeIds.forEachIndexed { approverIndex, nodeId -> captureStageNode(nodeId, "approver${approverIndex + 1}") }
                            }
                            tag("leave-submit").assertIsNotEnabled()
                            assertTrue(model.entitlementController.state.value == null)
                        }
                        step("native-back-discards-preview") { closePreview(); idle(); tag("nav-home").assertExists() }
                        checks += buildJsonObject { put("language", language.tag); put("theme", mode); put("case", caseIndex + 1); put("serverAndRenderedPreviewMatched", true); put("stageContentDisplayed", true); put("stageHeadingCaptured", true); put("submitRemainedDisabled", true); put("nativeBackClearedDraft", true) }
                    }
                }
                step("verify-requests-balances-and-native-sign-out") {
                    verifySnapshot?.invoke(); verifySnapshot = null
                    logout(); assertTrue(appSessionAbsent()); nativeSignOuts++; ownsLogin = false
                }
            }
            assertTrue(nativeSignOuts == 8)
        } catch (error: Throwable) { retain(error, stage) }
        finally {
            if (ownsLogin) {
                try {
                    compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
                    if (model.state.value.error != null) compose.onNodeWithText(text(R.string.ok)).performClick()
                    closePreview()
                } catch (error: Throwable) { retain(error, "native-preview-close-cleanup") }
                try { verifySnapshot?.invoke() }
                catch (error: Throwable) { retain(error, "requests-balances-cleanup-check") }
                try {
                    if (model.state.value.boot != null) { logout(); nativeSignOuts++ }
                    else if (model.tenantLogin.state.value.passwordChangeRequired) {
                        compose.onNodeWithText(text(R.string.sign_out)).performScrollTo().performClick(); waitForLogin()
                    }
                } catch (error: Throwable) { retain(error, "owned-native-sign-out-cleanup") }
                try {
                    // A failed native dialog/sign-out may still leave this test's authenticated
                    // session. Ownership requires the logged-out preflight and our actual login
                    // submission; this auth-only fallback never makes the acceptance pass.
                    if (failure != null && !appSessionAbsent()) {
                        fallbackCleanup = true
                        compose.runOnIdle { model.signOut() }; waitForLogin()
                    }
                    assertTrue(appSessionAbsent() && model.state.value.leaveDraft == null && model.state.value.leavePreview == null)
                    cleanupPassed = true
                } catch (error: Throwable) { retain(error, "owned-sign-out-cleanup") }
            } else cleanupPassed = true
            try {
                compose.activityRule.scenario.onActivity { languages.select(previousLanguage, it) }
                compose.waitUntil(20_000) { compose.activity.resources.configuration.locales[0].language == languages.currentState().effective.tag }
                captureLocale = null
            } catch (error: Throwable) { retain(error, "restore-original-language") }
            try {
                val result = buildJsonObject {
                    put("phase", "leavePreview"); put("passed", failure == null); put("cleanupPassed", cleanupPassed)
                    put("allNativeSignOutsCompleted", nativeSignOuts == 8); put("fallbackCleanup", fallbackCleanup)
                    put("lastStage", stage); put("checks", JsonArray(checks))
                    put("scope", "Native read-only new-leave previews only; no submit, review, withdrawal or business write; private identifiers and fingerprints omitted")
                }
                File(InstrumentationRegistry.getInstrumentation().targetContext.getExternalFilesDir(null), "qa-tenant-$attempt-leave-preview-evidence.json").writeText(result.toString())
            } catch (error: Throwable) { retain(error, "safe-preview-evidence-write") }
        }
        failure?.let { throw it }
    }

    private fun checkCurrentLanguageServiceError(language: AppLanguage, englishError: String?): String {
        val app = compose.activity.application as WorkPassApplication
        val api = WorkPassApi(app.sessionStore, BuildConfig.DEFAULT_SERVER_URL, BuildConfig.DEBUG)
        val error = runBlocking {
            runCatching { api.request("api/hr/mobile/people", query = mapOf("companyId" to arg("companyId"), "page" to "0")) }.exceptionOrNull()
        }
        assertTrue("The read-only invalid query must return a service error", error is ApiException)
        error as ApiException
        assertNotEquals("Rate limiting is not accepted as a localization proof", 429, error.status)
        assertTrue(error.status in 400..499)
        assertEquals(language.tag, error.responseLanguage)
        assertFalse(error.message.isNullOrBlank())
        if (language != AppLanguage.ENGLISH) assertNotEquals("The new service error must not fall back to English", englishError, error.message)
        model.showError(error.message!!)
        compose.onNodeWithText(error.message!!).assertIsDisplayed()
        screenshot("current-language-server-error")
        compose.onNodeWithText(text(R.string.ok)).performClick(); idle()
        record("${language.tag}-new-read-only-error-response-matches-request-locale")
        return error.message!!
    }

    private fun matrixText(checkpoint: JsonObject, key: String) = checkpoint.getValue(key).jsonPrimitive.content
    private fun matrixUpdate(checkpoint: JsonObject, vararg fields: Pair<String, JsonElement>): JsonObject =
        JsonObject(checkpoint + fields.toMap()).also { matrixCheckpoint.write(it) }
    private fun matrixApi(): WorkPassApi {
        val app = compose.activity.application as WorkPassApplication
        return WorkPassApi(app.sessionStore, BuildConfig.DEFAULT_SERVER_URL, BuildConfig.DEBUG)
    }
    private fun matrixIdentityMatches(checkpoint: JsonObject): Boolean {
        val expected = checkpoint.getValue("identity").jsonObject
        val visible = matrixIdentity(requireNotNull(model.state.value.boot))
        val fresh = runBlocking { matrixApi().bootstrap(matrixText(expected, "companyId")) }
        return visible == expected && matrixIdentity(fresh) == expected && matrixApi().hasStoredCookies()
    }
    private fun matrixReadLeave(checkpoint: JsonObject): JsonObject {
        val identity = checkpoint.getValue("identity").jsonObject
        val year = checkpoint.getValue("leaveYear").jsonPrimitive.int
        val snapshot = leaveReadSnapshot(matrixText(identity, "personId"), setOf(year), matrixText(identity, "companyId"))
        return matrixLeaveSnapshot(snapshot.requests, snapshot.balances.single(), matrixText(checkpoint, "leavePolicyId"))
    }
    private fun matrixAwaitReady() {
        compose.waitUntil(10_000) { compose.runOnIdle {
            val activity = compose.activity
            activity.lifecycle.currentState == Lifecycle.State.RESUMED && !activity.isFinishing && !activity.isDestroyed && activity.window.decorView.hasWindowFocus()
        } }
        compose.waitForIdle(); awaitDrawnFrame()
    }
    private fun matrixChooseLanguage(language: AppLanguage) {
        chooseLanguage(language); matrixAwaitReady()
        val app = compose.activity.application as WorkPassApplication
        assertTrue(app.languages.currentState().selected == language && AppLanguageRuntime.currentTag() == language.tag &&
            compose.activity.resources.configuration.locales[0].language == language.tag)
    }
    private fun selectMatrixLeaveYear(year: Int) {
        require(year in 2000..2199 && kotlin.math.abs(model.state.value.leaveYear - year) <= 1)
        if (model.state.value.leaveYear != year) {
            val arrow = if (model.state.value.leaveYear < year) "›" else "‹"
            compose.onNode(hasText(arrow) and hasClickAction()).performScrollTo().performClick(); idle()
        }
        assertTrue(model.state.value.leaveYear == year)
    }
    private fun matrixShowLeaveBalance(checkpoint: JsonObject) {
        tag("leave-tab-balances").performScrollTo().assertIsDisplayed().performClick(); idle()
        selectMatrixLeaveYear(checkpoint.getValue("leaveYear").jsonPrimitive.int)
        val policy = matrixText(checkpoint, "leavePolicyId")
        val displayed = requireNotNull(model.state.value.leaveBalances)
        val person = matrixText(checkpoint.getValue("identity").jsonObject, "personId")
        assertTrue(displayed.personId == person && displayed.items.count { it.policyId == policy && it.personId == person } == 1)
        val card = hasTestTag("leave-balance-$policy")
        compose.onNode(hasScrollToIndexAction()).performScrollToNode(card)
        compose.onNode(card).assertIsDisplayed()
    }
    private fun matrixSafeFailure(error: Throwable, stage: String) = AssertionError(
        "Single-session language matrix failed at $stage (${error.javaClass.simpleName}); private details omitted",
    )
    private fun matrixProof(name: String, value: JsonObject) {
        File(InstrumentationRegistry.getInstrumentation().targetContext.getExternalFilesDir(null), "qa-tenant-$attempt-$name.json")
            .writeText(value.toString())
    }

    /** Opt-in matrix: one genuine login, real language UI, encrypted handoff to host restart. */
    private fun liveSingleSessionLanguageMatrix() {
        var stage = "logged-out-preflight"
        try {
            phase("languages")
            require(singleSessionMatrixPhase && attempt.length in 1..80)
            assertTrue(matrixCheckpoint.read() == null)
            assertTrue(model.state.value.boot == null && appSessionAbsent() && !model.tenantLogin.state.value.passwordChangeRequired)
            listOf("personId", "payrollId", "payrollMonth", "leavePolicyId").forEach { require(arg(it).isNotBlank()) }
            YearMonth.parse(arg("payrollMonth"))
            args.getString("expectedWidthDp")?.toInt()?.let { assertEquals(it, compose.activity.resources.configuration.screenWidthDp) }
            args.getString("expectedFontScale")?.toFloat()?.let { assertEquals(it, compose.activity.resources.configuration.fontScale, 0.02f) }
            val languages = (compose.activity.application as WorkPassApplication).languages
            val original = requireNotNull(originalLanguage)
            val appearance = requireNotNull(originalAppearance)
            var checkpoint = buildJsonObject {
                put("attempt", attempt); put("preparePid", Process.myPid()); put("loginSubmissions", 0)
                put("matrixComplete", false); put("expectedCompanyId", arg("companyId")); put("expectedPersonId", arg("personId"))
                put("payrollId", arg("payrollId")); put("payrollMonth", arg("payrollMonth")); put("leavePolicyId", arg("leavePolicyId"))
                put("originalSelection", languages.currentState().selected.tag)
                put("originalLanguagePresent", original.present); put("originalLanguageValue", original.value?.let(::JsonPrimitive) ?: JsonNull)
                put("originalPlatformTags", original.platformTags?.let(::JsonPrimitive) ?: JsonNull)
                put("originalAppearancePresent", appearance.present); put("originalAppearanceValue", appearance.value?.let(::JsonPrimitive) ?: JsonNull)
            }
            matrixCheckpoint.write(checkpoint) // Durable before any language, theme or authentication action.
            val selectedLanguages = AppLanguage.entries.filter { it != AppLanguage.SYSTEM }
            stage = "public-company-search-eight-language-ui"
            if (model.tenantLogin.state.value.selected != null) tag("login-change-company").performScrollTo().performClick()
            tag("login-company-search").performScrollTo().performTextReplacement("")
            for (language in selectedLanguages) {
                matrixChooseLanguage(language); chooseAppearance("light"); captureLocale = "${language.tag}-light"
                assertTrue(model.state.value.boot == null && appSessionAbsent())
                tag("login-company-search").performScrollTo().assertIsDisplayed()
                assertNoEmailOrAddressInput(1); screenshot("company-search", hasTestTag("login-company-search"))
            }
            stage = "one-real-company-discovery"
            matrixChooseLanguage(AppLanguage.ENGLISH); captureLocale = "en-light"
            prepareSearch() // One real public company GET; no credentials have been entered.
            stage = "public-employee-login-eight-language-ui"
            for (language in selectedLanguages) {
                matrixChooseLanguage(language); captureLocale = "${language.tag}-light"
                assertTrue(model.state.value.boot == null && appSessionAbsent())
                assertNoEmailOrAddressInput(2)
                assertCredentialBlank("login-employee-number"); assertCredentialBlank("login-password")
                tag("login-password").performScrollTo().assertIsDisplayed()
                tag("login-employee-number").assertIsDisplayed()
                screenshot("employee-number-login", hasTestTag("login-password"))
            }
            stage = "single-real-company-employee-login"
            matrixChooseLanguage(AppLanguage.ENGLISH); captureLocale = "en-light"
            enterLogin(arg("password")) {
                checkpoint = matrixUpdate(checkpoint, "loginSubmissions" to JsonPrimitive(1))
            }
            waitForWorkspace()
            val identity = matrixIdentity(requireNotNull(model.state.value.boot))
            assertTrue(matrixText(identity, "companyId") == arg("companyId") && matrixText(identity, "personId") == arg("personId"))
            checkpoint = matrixUpdate(checkpoint, "identity" to identity, "leaveYear" to JsonPrimitive(model.state.value.leaveYear))
            val retainedModel = model
            var englishError: String? = null
            for (language in selectedLanguages) {
                stage = "real-profile-language-switch"
                nav("profile"); matrixChooseLanguage(language)
                assertTrue(languages.currentState().selected == language && AppLanguageRuntime.currentTag() == language.tag)
                assertSame(retainedModel, compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] })
                assertTrue(matrixIdentityMatches(checkpoint))
                for (mode in listOf("light", "dark")) {
                    stage = "authenticated-read-only-page-matrix"
                    captureLocale = "${language.tag}-$mode"
                    nav("profile"); chooseAppearance(mode); nav("home")
                    assertTrue(matrixIdentityMatches(checkpoint))
                    val message = checkCurrentLanguageServiceError(language, englishError)
                    if (language == AppLanguage.ENGLISH) englishError = message
                    tag("home-list").performScrollToIndex(0); tag("home-welcome").assertIsDisplayed()
                    val config = compose.activity.resources.configuration
                    if (config.screenWidthDp < 360 || config.fontScale > 1.15f) tag("home-artwork").assertDoesNotExist()
                    else tag("home-artwork").assertExists()
                    screenshot("home")
                    tag("home-list").performScrollToNode(hasText(text(R.string.quick_actions)))
                    compose.onNodeWithText(text(R.string.quick_actions)).assertIsDisplayed(); screenshot("quick-actions")
                    tag("home-list").performScrollToNode(hasText(text(R.string.leave_new)))
                    compose.onNodeWithText(text(R.string.leave_new)).assertIsDisplayed(); screenshot("quick-action-cards")
                    if (model.state.value.attendanceConfiguration?.canRead == true) {
                        val attendance = text(R.string.inline_attendance_clock_break_corrections_95be0442)
                        tag("home-list").performScrollToNode(hasText(attendance)); compose.onNodeWithText(attendance).performClick(); idle()
                        assertNull(model.attendanceController.state.value?.error)
                        tag("attendance-tab-clock").performScrollTo().performClick(); idle(); screenshot("attendance")
                        val bitmap = InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot()
                        try {
                            val heightId = compose.activity.resources.getIdentifier("status_bar_height", "dimen", "android")
                            val barHeight = compose.activity.resources.getDimensionPixelSize(heightId)
                            val luminance = androidx.core.graphics.ColorUtils.calculateLuminance(bitmap.getPixel(bitmap.width / 2, barHeight / 2))
                            if (mode == "dark") assertTrue(luminance < 0.2) else assertTrue(luminance > 0.8)
                        } finally { bitmap.recycle() }
                        compose.onNodeWithText(text(R.string.inline_back_5db5cac5)).performClick(); idle()
                    }
                    nav("leave"); tag("leave-tab-requests").performScrollTo().assertIsDisplayed().performClick(); idle(); screenshot("leave-requests")
                    assertTrue(model.state.value.leaveScope == "mine")
                    matrixShowLeaveBalance(checkpoint); screenshot("leave-balances")
                    val leave = matrixReadLeave(checkpoint)
                    if (checkpoint["leaveSnapshot"] == null) checkpoint = matrixUpdate(checkpoint, "leaveSnapshot" to leave)
                    else assertTrue(checkpoint.getValue("leaveSnapshot") == leave)
                    tag("leave-tab-calendar").performScrollTo().assertIsDisplayed().performClick(); idle(); screenshot("leave-calendar")
                    nav("payroll"); assertNull(model.payrollController.state.value?.error); screenshot("payroll", hasTestTag("payroll-list"))
                    val detail = inspectPayrollReadability()
                    assertTrue(detail.id == arg("payrollId") && detail.period == arg("payrollMonth") && detail.personId == arg("personId"))
                    val payroll = matrixPayrollSnapshot(detail)
                    if (checkpoint["payrollSnapshot"] == null) checkpoint = matrixUpdate(checkpoint, "payrollSnapshot" to payroll)
                    else assertTrue(checkpoint.getValue("payrollSnapshot") == payroll)
                    nav("profile"); tag("language-settings").performScrollTo().assertIsDisplayed(); screenshot("profile-settings")
                    openLanguageSettings(language); tag("language-option-${language.tag}").performScrollTo().assertIsSelected()
                    screenshot("language-picker"); tag("language-cancel").performClick()
                    record("${language.tag}-$mode-same-identity-payroll-balance-and-own-request-snapshot")
                }
            }
            stage = "persist-matrix-handoff"
            assertTrue(languages.currentState().selected == AppLanguage.TAMIL && AppLanguageRuntime.currentTag() == "ta")
            assertTrue(checkpoint.getValue("loginSubmissions").jsonPrimitive.int == 1 && matrixIdentityMatches(checkpoint))
            checkpoint = matrixUpdate(checkpoint, "matrixComplete" to JsonPrimitive(true), "preparePid" to JsonPrimitive(Process.myPid()))
            assertTrue(checkpoint.getValue("matrixComplete").jsonPrimitive.boolean)
            record("one-authentication-eight-language-public-ui-and-sixteen-business-page-matrix")
            report()
        } catch (error: Throwable) { throw matrixSafeFailure(error, stage) }
        finally { captureLocale = null } // Session/display restoration belongs to host-invoked cleanup.
    }

    @Test fun verifyLanguageMatrixSessionRestart() {
        var stage = "restart-checkpoint"
        var failure: AssertionError? = null
        var failureType: String? = null
        var preparePid = -1
        val currentPid = Process.myPid()
        var freshProcess = false; var startupLanguageMatched = false; var sameIdentity = false
        var realBootstrapVerified = false; var samePayrollRecord = false; var sameLeaveBalanceAndRequestSnapshot = false
        var noAdditionalLogin = false
        try {
            require(singleSessionMatrixPhase && arg("phase") == "languagesRestart")
            val checkpoint = requireNotNull(matrixCheckpoint.read())
            assertTrue(matrixText(checkpoint, "attempt") == attempt && checkpoint.getValue("matrixComplete").jsonPrimitive.boolean)
            preparePid = checkpoint.getValue("preparePid").jsonPrimitive.int
            freshProcess = preparePid > 0 && preparePid != currentPid; assertTrue(freshProcess)
            stage = "restart-startup-language-before-any-setting"
            val app = compose.activity.application as WorkPassApplication
            startupLanguageMatched = languagePreferences.getString(AppLanguageManager.SELECTION, null) == "ta" &&
                app.languages.currentState().selected == AppLanguage.TAMIL &&
                compose.activity.resources.configuration.locales[0].language == "ta" && Locale.getDefault().language == "ta" &&
                AppLanguageRuntime.currentTag() == "ta" && (Build.VERSION.SDK_INT < 33 || app.getSystemService(LocaleManager::class.java).applicationLocales.toLanguageTags() == "ta")
            assertTrue(startupLanguageMatched)
            noAdditionalLogin = checkpoint.getValue("loginSubmissions").jsonPrimitive.int == 1; assertTrue(noAdditionalLogin)
            stage = "restart-real-authenticated-bootstrap"
            idle(); tag("nav-home").assertExists()
            sameIdentity = matrixIdentity(requireNotNull(model.state.value.boot)) == checkpoint.getValue("identity")
            assertTrue(sameIdentity)
            realBootstrapVerified = matrixIdentityMatches(checkpoint); assertTrue(realBootstrapVerified)
            captureLocale = "ta-restart"
            screenshot("session-restored", hasTestTag("nav-home"))
            stage = "restart-same-payroll-and-leave-snapshots"
            nav("payroll")
            val detail = inspectPayrollReadability(matrixText(checkpoint, "payrollMonth"), matrixText(checkpoint, "payrollId"))
            samePayrollRecord = matrixPayrollSnapshot(detail) == checkpoint.getValue("payrollSnapshot"); assertTrue(samePayrollRecord)
            nav("leave"); tag("leave-tab-requests").performScrollTo().assertIsDisplayed().performClick(); idle()
            assertTrue(model.state.value.leaveScope == "mine")
            matrixShowLeaveBalance(checkpoint); screenshot("leave-balance-restored")
            sameLeaveBalanceAndRequestSnapshot = matrixReadLeave(checkpoint) == checkpoint.getValue("leaveSnapshot")
            assertTrue(sameLeaveBalanceAndRequestSnapshot && matrixIdentityMatches(checkpoint))
            nav("profile"); openLanguageSettings(AppLanguage.TAMIL)
            tag("language-option-ta").performScrollTo().assertIsSelected(); tag("language-cancel").performClick()
            stage = "restart-verified"
        } catch (error: Throwable) { failureType = error.javaClass.simpleName; failure = matrixSafeFailure(error, stage) }
        finally {
            captureLocale = null
            try { matrixProof("session-restart", buildJsonObject {
                put("phase", "languagesRestart"); put("attempt", attempt); put("passed", failure == null)
                put("preparePid", preparePid); put("currentPid", currentPid); put("expectedLanguage", "ta")
                put("freshProcess", freshProcess); put("startupLanguageMatched", startupLanguageMatched); put("sameIdentity", sameIdentity)
                put("realBootstrapVerified", realBootstrapVerified); put("samePayrollRecord", samePayrollRecord)
                put("sameLeaveBalanceAndRequestSnapshot", sameLeaveBalanceAndRequestSnapshot); put("noAdditionalLogin", noAdditionalLogin)
                put("lastStage", stage); put("failureType", failureType?.let(::JsonPrimitive) ?: JsonNull)
            }) } catch (error: Throwable) { failure = failure ?: matrixSafeFailure(error, "write-restart-proof") }
        }
        failure?.let { throw it }
    }

    private fun restoreMatrixLanguage(checkpoint: JsonObject) {
        val app = compose.activity.application as WorkPassApplication
        val previous = AppLanguage.fromStored(matrixText(checkpoint, "originalSelection"))
        compose.activityRule.scenario.onActivity { activity ->
            if (Build.VERSION.SDK_INT >= 33) {
                app.getSystemService(LocaleManager::class.java).applicationLocales = LocaleList.forLanguageTags(matrixText(checkpoint, "originalPlatformTags"))
                app.languages.refresh()
            } else app.languages.select(previous, activity)
        }
        compose.waitUntil(20_000) { runCatching {
            app.languages.currentState().selected == previous && compose.activity.resources.configuration.locales[0].language == app.languages.currentState().effective.tag
        }.getOrDefault(false) }
        // Cleanup can be restoring after an error dialog. Wait for the locale lifecycle,
        // without requiring the underlying Activity window to own dialog focus.
        compose.waitUntil(10_000) { compose.runOnIdle {
            compose.activity.lifecycle.currentState == Lifecycle.State.RESUMED && !compose.activity.isFinishing && !compose.activity.isDestroyed
        } }
        InstrumentationRegistry.getInstrumentation().waitForIdleSync(); compose.waitForIdle()
        val present = checkpoint.getValue("originalLanguagePresent").jsonPrimitive.boolean
        val value = checkpoint.getValue("originalLanguageValue").jsonPrimitive.contentOrNull
        InstrumentationRegistry.getInstrumentation().runOnMainSync {
            app.languages.refresh()
            val edit = languagePreferences.edit()
            if (present) edit.putString(AppLanguageManager.SELECTION, value) else edit.remove(AppLanguageManager.SELECTION)
            assertTrue(edit.commit())
        }
        assertTrue(languagePreferences.contains(AppLanguageManager.SELECTION) == present && languagePreferences.getString(AppLanguageManager.SELECTION, null) == value)
        if (Build.VERSION.SDK_INT >= 33) assertTrue(app.getSystemService(LocaleManager::class.java).applicationLocales.toLanguageTags() == matrixText(checkpoint, "originalPlatformTags"))
    }

    @Test fun cleanupLanguageMatrixSession() {
        var stage = "cleanup-checkpoint"
        var failure: AssertionError? = null
        var failureType: String? = null
        var checkpointFound = false; var safeNoOp = false; var ownedSessionFound = false
        var nativeLogout = false; var fallbackCleanup = false; var sessionAbsent = false
        var languageRestored = false; var themeRestored = false; var checkpointRemoved = false
        fun retain(error: Throwable, at: String) {
            if (failureType == null) failureType = error.javaClass.simpleName
            val safe = matrixSafeFailure(error, at)
            failure?.addSuppressed(safe) ?: run { failure = safe }
        }
        try {
            require(singleSessionMatrixPhase && arg("phase") == "languagesCleanup")
            val checkpoint = matrixCheckpoint.read()
            checkpointFound = checkpoint != null
            if (checkpoint == null) {
                // No owned checkpoint: report the no-op without touching someone else's session.
                safeNoOp = true; sessionAbsent = appSessionAbsent()
                languageRestored = true; themeRestored = true; checkpointRemoved = true
                stage = "cleanup-safe-no-op"
            } else {
                assertTrue(matrixText(checkpoint, "attempt") == attempt)
                val submitted = checkpoint.getValue("loginSubmissions").jsonPrimitive.int == 1
                var identitySafe = false
                fun ownedIdentity(boot: Bootstrap): Boolean {
                    checkpoint["identity"]?.let { expected -> return runCatching { matrixIdentity(boot) == expected }.getOrDefault(false) }
                    return boot.company?.id == matrixText(checkpoint, "expectedCompanyId") &&
                        boot.membership?.personId == matrixText(checkpoint, "expectedPersonId") && boot.profile?.id == matrixText(checkpoint, "expectedPersonId")
                }
                // A visible foreign identity is never safe. An absent bootstrap is only "not foreign".
                fun noForeignIdentityVisible(): Boolean = model.state.value.boot?.let(::ownedIdentity) ?: true
                // ANDROID-QA-SESSION-001: revocation needs positive proof of ownership. When no
                // bootstrap is visible, the stored session is unknown and may belong to someone
                // else, so ask the server who it is before signing it out.
                fun ownedIdentityVerified(): Boolean {
                    model.state.value.boot?.let { return ownedIdentity(it) }
                    if (appSessionAbsent()) return false
                    val company = checkpoint["identity"]?.jsonObject?.let { matrixText(it, "companyId") } ?: matrixText(checkpoint, "expectedCompanyId")
                    return runCatching { ownedIdentity(runBlocking { matrixApi().bootstrap(company) }) }.getOrDefault(false)
                }
                stage = "cleanup-owned-authentication"
                try {
                    identitySafe = noForeignIdentityVisible()
                    compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
                    val boot = model.state.value.boot
                    identitySafe = noForeignIdentityVisible()
                    assertTrue(identitySafe)
                    ownedSessionFound = submitted && !appSessionAbsent()
                    if (model.state.value.error != null) compose.onNodeWithText(text(R.string.ok)).performClick()
                    compose.onAllNodesWithTag("language-cancel").fetchSemanticsNodes().singleOrNull()?.let { tag("language-cancel").performClick() }
                    compose.onAllNodesWithTag("appearance-done").fetchSemanticsNodes().singleOrNull()?.let { tag("appearance-done").performClick() }
                    if (ownedSessionFound) {
                        if (model.payrollController.state.value?.detail != null) tag("payroll-back").performClick()
                        assertTrue(boot != null)
                        logout(); assertTrue(appSessionAbsent()); nativeLogout = true
                    } else assertTrue(appSessionAbsent())
                } catch (error: Throwable) { retain(error, stage) }
                // Failure-only cleanup of our submitted login; never revoke a different identity.
                if (failure != null && submitted && identitySafe && !appSessionAbsent() && ownedIdentityVerified()) {
                    try {
                        fallbackCleanup = true
                        compose.runOnIdle { model.signOut() }; waitForLogin()
                    } catch (error: Throwable) { retain(error, "cleanup-owned-authentication-fallback") }
                }
                sessionAbsent = appSessionAbsent()
                if (!sessionAbsent) retain(AssertionError("Owned authentication remains"), "cleanup-session-absence")
                stage = "cleanup-original-language"
                try { restoreMatrixLanguage(checkpoint); languageRestored = true }
                catch (error: Throwable) { retain(error, stage) }
                stage = "cleanup-original-appearance"
                try {
                    val present = checkpoint.getValue("originalAppearancePresent").jsonPrimitive.boolean
                    val value = checkpoint.getValue("originalAppearanceValue").jsonPrimitive.contentOrNull
                    val edit = appearancePreferences.edit()
                    if (present) edit.putString(ThemePreferences.MODE_KEY, value) else edit.remove(ThemePreferences.MODE_KEY)
                    assertTrue(edit.commit())
                    themeRestored = appearancePreferences.contains(ThemePreferences.MODE_KEY) == present && appearancePreferences.getString(ThemePreferences.MODE_KEY, null) == value
                    assertTrue(themeRestored)
                } catch (error: Throwable) { retain(error, stage) }
                if (sessionAbsent && languageRestored && themeRestored) {
                    stage = "cleanup-owned-checkpoint"
                    matrixCheckpoint.remove(); checkpointRemoved = matrixCheckpoint.read() == null
                    assertTrue(checkpointRemoved)
                }
                if (failure == null) stage = "cleanup-verified"
            }
        } catch (error: Throwable) { retain(error, stage) }
        finally {
            try { matrixProof("session-cleanup", buildJsonObject {
                put("phase", "languagesCleanup"); put("attempt", attempt); put("passed", failure == null)
                put("checkpointFound", checkpointFound); put("safeNoOp", safeNoOp); put("ownedSessionFound", ownedSessionFound)
                put("nativeLogout", nativeLogout); put("fallbackCleanup", fallbackCleanup); put("sessionAbsent", sessionAbsent)
                put("languageRestored", languageRestored); put("themeRestored", themeRestored); put("checkpointRemoved", checkpointRemoved)
                put("lastStage", stage); put("failureType", failureType?.let(::JsonPrimitive) ?: JsonNull)
            }) } catch (error: Throwable) { retain(error, "write-cleanup-proof") }
        }
        failure?.let { throw it }
    }

    private fun liveVisualPages(selectedLanguages: List<AppLanguage>, scenario: String) {
        phase(scenario)
        val languages = (compose.activity.application as WorkPassApplication).languages
        val previous = languages.currentState().selected
        args.getString("expectedWidthDp")?.toInt()?.let { assertEquals(it, compose.activity.resources.configuration.screenWidthDp) }
        args.getString("expectedFontScale")?.toFloat()?.let { assertEquals(it, compose.activity.resources.configuration.fontScale, 0.02f) }
        var englishError: String? = null
        try {
            if (model.state.value.boot != null) logout()
            for (language in selectedLanguages) {
                chooseLanguage(language)
                assertEquals(language.tag, AppLanguageRuntime.currentTag())
                assertEquals(language, languages.currentState().selected)
                for (mode in listOf("light", "dark")) {
                    captureLocale = "${language.tag}-$mode"
                    if (mode == "dark") nav("profile")
                    chooseAppearance(mode)
                    if (mode == "light") { prepareSearch(); enterLogin(arg("password")); waitForWorkspace() }
                    else nav("home")
                    if (scenario == "languages") {
                        val message = checkCurrentLanguageServiceError(language, englishError)
                        if (language == AppLanguage.ENGLISH) englishError = message
                    }
                    tag("home-list").performScrollToIndex(0)
                    tag("home-welcome").assertIsDisplayed()
                    val config = compose.activity.resources.configuration
                    if (config.screenWidthDp < 360 || config.fontScale > 1.15f) tag("home-artwork").assertDoesNotExist()
                    else tag("home-artwork").assertExists()
                    screenshot("home")
                    tag("home-list").performScrollToNode(hasText(text(R.string.quick_actions)))
                    compose.onNodeWithText(text(R.string.quick_actions)).assertIsDisplayed(); screenshot("quick-actions")
                    val leaveAction = text(R.string.leave_new)
                    tag("home-list").performScrollToNode(hasText(leaveAction))
                    compose.onNodeWithText(leaveAction).assertIsDisplayed(); screenshot("quick-action-cards")
                    if (model.state.value.attendanceConfiguration?.canRead == true) {
                        val attendance = text(R.string.inline_attendance_clock_break_corrections_95be0442)
                        tag("home-list").performScrollToNode(hasText(attendance)); compose.onNodeWithText(attendance).performClick(); idle()
                        assertNull(model.attendanceController.state.value?.error)
                        tag("attendance-tab-clock").performScrollTo().performClick(); idle(); screenshot("attendance")
                        val bitmap = InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot()
                        try {
                            val heightId = compose.activity.resources.getIdentifier("status_bar_height", "dimen", "android")
                            val barHeight = compose.activity.resources.getDimensionPixelSize(heightId)
                            val luminance = androidx.core.graphics.ColorUtils.calculateLuminance(bitmap.getPixel(bitmap.width / 2, barHeight / 2))
                            if (mode == "dark") assertTrue("Dark attendance system-bar background", luminance < 0.2)
                            else assertTrue("Light attendance system-bar background", luminance > 0.8)
                        } finally { bitmap.recycle() }
                        compose.onNodeWithText(text(R.string.inline_back_5db5cac5)).performClick(); idle()
                    }
                    nav("leave"); screenshot("leave-requests")
                    tag("leave-tab-balances").performClick(); idle(); screenshot("leave-balances")
                    tag("leave-tab-calendar").performClick(); idle(); screenshot("leave-calendar")
                    nav("payroll"); assertNull(model.payrollController.state.value?.error); screenshot("payroll", hasTestTag("payroll-list"))
                    if (args.getString("payrollId") != null) inspectPayrollReadability()
                    nav("profile"); tag("language-settings").performScrollTo().assertIsDisplayed(); screenshot("profile-settings")
                    openLanguageSettings(language)
                    tag("language-option-${language.tag}").performScrollTo().assertIsSelected()
                    screenshot("language-picker"); tag("language-cancel").performClick()
                    record("${language.tag}-$mode-read-only-visual-navigation")
                }
                logout(); assertRememberedCompany()
                record("${language.tag}-sign-out-keeps-company-hint")
            }
            report()
        } finally {
            compose.activityRule.scenario.onActivity { activity ->
                languages.select(previous, activity)
            }
            compose.waitUntil(20_000) { runCatching { compose.activity.resources.configuration.locales[0].language == languages.currentState().effective.tag }.getOrDefault(false) }
            captureLocale = null
        }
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
        tag("payroll-list").performScrollToNode(hasTestTag("month-selector-current")); tag("month-selector-current").performClick()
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
    private fun inspectPayrollReadability(month: String = arg("payrollMonth"), payrollId: String = arg("payrollId")): PayrollDetail {
        selectPayrollMonth(month)
        val row = model.payrollController.state.value?.records?.items.orEmpty().single { it.id == payrollId }
        assertTrue(row.canOpenRecord)
        tag("payroll-list").performScrollToNode(hasTestTag("payroll-open-$payrollId")); tag("payroll-open-$payrollId").performClick(); idle()
        val detail = requireNotNull(model.payrollController.state.value?.detail)
        assertEquals(row.totals, detail.totals)
        assertEquals(row.status, detail.status)
        assertEquals(row.publicationStatus, detail.publicationStatus)
        screenshot("payroll-detail-overview", hasTestTag("payroll-overview"))
        tag("payroll-detail").performScrollToNode(hasTestTag("payroll-tab-lines")); tag("payroll-tab-lines").performClick(); idle()
        screenshot("payroll-detail-navigation")
        val lines = model.payrollController.state.value?.lines?.items.orEmpty()
        if (lines.isNotEmpty()) {
            tag("payroll-detail").performScrollToNode(hasTestTag("payroll-line-label-${lines.first().id}"))
            screenshot("payroll-detail-lines")
        }
        tag("payroll-detail").performScrollToNode(hasTestTag("payroll-more")); tag("payroll-more").performClick()
        tag("payroll-tab-allocations").assertExists(); tag("payroll-tab-leave").assertExists()
        screenshot("payroll-detail-secondary-navigation")
        compose.onNodeWithText(text(R.string.inline_cancel_998b9c48)).performClick()
        tag("payroll-back").performClick(); idle()
        record("payroll-original-totals-status-and-authorized-sections-preserved")
        return detail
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
            screenshot("payroll-$mode-summary", hasTestTag("payroll-overview"))
            val coverage = text(R.string.inline_payroll_record_and_coverage_97d808b5)
            tag("payroll-detail").performScrollToNode(hasText(coverage)); compose.onNodeWithText(coverage).performClick()
            compose.onNodeWithText(text(R.string.inline_timezone_e60a103f)).performScrollTo().assertIsDisplayed()
            screenshot("payroll-$mode-expanded"); record("payroll-$mode-summary-and-expanded-record")
            nav("leave"); tag("leave-tab-balances").performClick(); idle()
            val balanceId = args.getString("leavePolicyId") ?: model.state.value.leaveBalances?.items?.firstOrNull()?.policyId
            requireNotNull(balanceId) { "Dense-page fixture needs a real managed leave balance" }
            val cardTag = "leave-balance-$balanceId"
            compose.onNode(hasScrollToIndexAction()).performScrollToNode(hasTestTag(cardTag))
            tag(cardTag).assertExists(); screenshot("leave-$mode-balance")
            val breakdown = hasText(text(R.string.inline_balance_breakdown_c42b57b5)) and hasAnyAncestor(hasTestTag(cardTag))
            compose.onNode(breakdown).performScrollTo().performClick()
            compose.onNode(hasText(text(R.string.leave_balance_grant)) and hasAnyAncestor(hasTestTag(cardTag))).performScrollTo().assertIsDisplayed()
            screenshot("leave-$mode-expanded"); record("leave-$mode-balance-and-expanded-breakdown")
        }
        logout(); report()
    }
}
