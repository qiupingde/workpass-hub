package com.workpasshub.android

import android.app.LocaleManager
import android.content.Context
import android.os.Build
import android.os.LocaleList
import android.os.Process
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.workpasshub.android.i18n.AppLanguage
import com.workpasshub.android.i18n.AppLanguageRuntime
import com.workpasshub.android.ui.WorkPassViewModel
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.util.Locale

/**
 * Invoke prepare -> host am force-stop -> verify in separate instrumentation processes.
 * Every invocation needs the same attempt argument and its matching phase argument.
 * The host must invoke restore in finally, including when prepare or verify fails.
 * Only display preferences and a private QA checkpoint are changed; the fixture must be logged out.
 */
@RunWith(AndroidJUnit4::class)
class ProcessLanguagePersistenceQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val args get() = InstrumentationRegistry.getArguments()
    private val app get() = compose.activity.application as WorkPassApplication
    private val checkpoint get() = InstrumentationRegistry.getInstrumentation().targetContext
        .getSharedPreferences("workpass_qa_process_language", Context.MODE_PRIVATE)
    private val languagePreferences get() = InstrumentationRegistry.getInstrumentation().targetContext
        .getSharedPreferences("workpass_language", Context.MODE_PRIVATE)
    private val attempt get() = requireNotNull(args.getString("attempt")) { "Missing QA attempt" }.also {
        require(it.matches(Regex("[A-Za-z0-9_-]{1,80}"))) { "Invalid QA attempt" }
    }

    private fun phase(expected: String) {
        assertEquals("Invoke the selected method with its matching phase", expected, args.getString("phase"))
        attempt
    }

    private fun requireLoggedOutFixture() {
        val model = compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] }
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
        assertNull("Use a logged-out fixture; this test never signs out an existing session", model.state.value.boot)
        assertNull("Resolve an existing app error before the persistence test", model.state.value.error)
        assertFalse("Finish or cancel the existing password-change flow first", model.tenantLogin.state.value.passwordChangeRequired)
        compose.onNodeWithTag("language-settings").assertExists()
    }

    private fun waitForLanguage(language: AppLanguage) {
        compose.waitUntil(20_000) {
            runCatching {
                val state = app.languages.currentState()
                state.selected == language &&
                    compose.activity.resources.configuration.locales[0].language == state.effective.tag &&
                    AppLanguageRuntime.currentTag() == state.effective.tag
            }.getOrDefault(false)
        }
        compose.waitForIdle()
    }

    @Test fun prepare() {
        phase("prepare")
        requireLoggedOutFixture()
        assertFalse("A prior persistence checkpoint needs explicit restoration before another attempt", checkpoint.contains("attempt"))
        val previous = compose.runOnIdle { app.languages.currentState().selected }
        val editor = checkpoint.edit()
            .putString("attempt", attempt)
            .putString("previous_language", previous.tag)
            .putBoolean("previous_preference_present", languagePreferences.contains("selected_language"))
            .putString("previous_preference", languagePreferences.getString("selected_language", null))
            .putInt("prepare_pid", Process.myPid())
        if (Build.VERSION.SDK_INT >= 33) {
            editor.putString("previous_platform_locales", app.getSystemService(LocaleManager::class.java).applicationLocales.toLanguageTags())
        }
        assertTrue("Persist the restoration checkpoint before changing language", editor.commit())

        compose.onNodeWithTag("language-settings").performScrollTo().performClick()
        compose.onNodeWithTag("language-option-ta").performScrollTo().performClick().assertIsSelected()
        compose.onNodeWithTag("language-apply").performClick()
        waitForLanguage(AppLanguage.TAMIL)
        assertEquals("ta", languagePreferences.getString("selected_language", null))
        assertEquals("மொழி", compose.activity.getString(R.string.language_title))
        assertTrue("Persist that preparation finished", checkpoint.edit().putBoolean("prepared", true).commit())
        // Deliberately leave Tamil selected. The host now force-stops the app before verify.
    }

    @Test fun verify() {
        phase("verify")
        try {
            assertEquals("Verify must use the preparation attempt", attempt, checkpoint.getString("attempt", null))
            assertTrue("Preparation must have completed", checkpoint.getBoolean("prepared", false))
            assertNotEquals("Verification must run in a new app process", checkpoint.getInt("prepare_pid", -1), Process.myPid())
            // Read startup state before selecting a language or opening any settings control.
            assertEquals("ta", languagePreferences.getString("selected_language", null))
            assertEquals(AppLanguage.TAMIL, app.languages.currentState().selected)
            assertEquals("ta", compose.activity.resources.configuration.locales[0].language)
            assertEquals("ta", Locale.getDefault().language)
            assertEquals("ta", AppLanguageRuntime.currentTag())
            assertEquals("மொழி", compose.activity.getString(R.string.language_title))
            if (Build.VERSION.SDK_INT >= 33) {
                assertEquals("ta", app.getSystemService(LocaleManager::class.java).applicationLocales.toLanguageTags())
            }
            requireLoggedOutFixture()
            compose.onNodeWithTag("language-settings").performScrollTo().performClick()
            compose.onNodeWithTag("language-option-ta").performScrollTo().assertIsSelected()
            compose.onNodeWithTag("language-cancel").performClick()
        } finally {
            restoreSavedLanguage()
        }
    }

    @Test fun restore() {
        phase("restore")
        restoreSavedLanguage()
    }

    private fun restoreSavedLanguage() {
        if (!checkpoint.contains("attempt")) return // Idempotent host cleanup after successful verify.
        assertEquals("Never overwrite another persistence attempt's checkpoint", attempt, checkpoint.getString("attempt", null))
        val previousTag = checkpoint.getString("previous_language", null)
        val previous = requireNotNull(AppLanguage.entries.firstOrNull { it.tag == previousTag }) { "Invalid saved language checkpoint" }
        val previousPreference = checkpoint.getString("previous_preference", null)
        val previousPreferencePresent = checkpoint.getBoolean("previous_preference_present", false)
        compose.activityRule.scenario.onActivity { activity ->
            if (Build.VERSION.SDK_INT >= 33) {
                val tags = requireNotNull(checkpoint.getString("previous_platform_locales", null)) { "Missing original platform locales" }
                app.getSystemService(LocaleManager::class.java).applicationLocales = LocaleList.forLanguageTags(tags)
                app.languages.refresh()
            } else {
                app.languages.select(previous, activity)
            }
        }
        waitForLanguage(previous)
        // Restore absence as absence on pre-33 devices instead of materializing a system choice.
        val editor = languagePreferences.edit()
        if (previousPreferencePresent) editor.putString("selected_language", previousPreference)
        else editor.remove("selected_language")
        assertTrue("Restore the original stored preference", editor.commit())
        assertEquals(previousPreferencePresent, languagePreferences.contains("selected_language"))
        assertEquals(previousPreference, languagePreferences.getString("selected_language", null))
        val cleanup = checkpoint.edit()
        listOf("attempt", "previous_language", "previous_preference_present", "previous_preference", "prepare_pid", "previous_platform_locales", "prepared")
            .forEach { cleanup.remove(it) }
        assertTrue("Remove only this test's completed checkpoint", cleanup.commit())
    }
}
