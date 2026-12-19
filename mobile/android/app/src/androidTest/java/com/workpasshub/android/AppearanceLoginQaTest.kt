package com.workpasshub.android

import android.content.Context
import android.content.res.Configuration
import android.graphics.Bitmap
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.core.view.WindowCompat
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.workpasshub.android.ui.ThemePreferences
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/** Read-only login showcase: no fixture injection, sign-in, session clearing, or server mutation. */
@RunWith(AndroidJUnit4::class)
class AppearanceLoginQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val preferences get() = InstrumentationRegistry.getInstrumentation().targetContext
        .getSharedPreferences(ThemePreferences.FILE_NAME, Context.MODE_PRIVATE)
    private var previous: String? = null

    @Before fun rememberPreference() { previous = preferences.getString(ThemePreferences.MODE_KEY, null) }
    @After fun restorePreference() { preferences.edit().putString(ThemePreferences.MODE_KEY, previous).commit() }

    private fun settings() = compose.onNodeWithTag("appearance-settings")
    private fun option(mode: String) = compose.onNodeWithTag("appearance-option-$mode")
    private fun shot(name: String) {
        compose.waitForIdle()
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        instrumentation.waitForIdleSync()
        Thread.sleep(250)
        instrumentation.uiAutomation.takeScreenshot().let { bitmap ->
            File(instrumentation.targetContext.getExternalFilesDir(null), "qa-appearance-$name.png").outputStream()
                .use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
            bitmap.recycle()
        }
    }

    @Test fun loginThemeChoicesApplyAndSurviveActivityRecreation() {
        compose.waitUntil(20_000) {
            compose.onAllNodesWithTag("login-artwork").fetchSemanticsNodes().isNotEmpty()
        }
        // The login UI must actually be present; an existing authenticated session is never cleared here.
        compose.onNodeWithTag("login-artwork").assertExists()
        settings().performScrollTo().performClick()
        option("light").performClick().assertIsSelected()
        shot("options-light")
        compose.onNodeWithTag("appearance-done").performClick()
        compose.onNodeWithTag("login-artwork").performScrollTo()
        shot("login-light")
        compose.runOnIdle {
            assertTrue(WindowCompat.getInsetsController(compose.activity.window, compose.activity.window.decorView).isAppearanceLightStatusBars)
        }
        settings().performScrollTo().performClick()
        option("dark").performClick().assertIsSelected()
        shot("options-dark")
        compose.onNodeWithTag("appearance-done").performClick()
        compose.onNodeWithTag("login-artwork").performScrollTo()
        shot("login-dark")
        compose.activityRule.scenario.recreate()
        compose.waitForIdle()
        settings().performScrollTo().performClick()
        option("dark").assertIsSelected()
        compose.runOnIdle {
            assertFalse(WindowCompat.getInsetsController(compose.activity.window, compose.activity.window.decorView).isAppearanceLightStatusBars)
            assertEquals("dark", preferences.getString(ThemePreferences.MODE_KEY, null))
        }
        option("system").performClick().assertIsSelected()
        shot("options-system")
        compose.onNodeWithTag("appearance-done").performClick()
        compose.runOnIdle {
            val systemDark = compose.activity.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
            assertEquals(!systemDark, WindowCompat.getInsetsController(compose.activity.window, compose.activity.window.decorView).isAppearanceLightStatusBars)
        }
    }
}
