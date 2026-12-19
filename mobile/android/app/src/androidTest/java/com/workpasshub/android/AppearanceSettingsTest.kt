package com.workpasshub.android

import android.app.Activity
import android.app.DatePickerDialog
import android.app.TimePickerDialog
import android.content.Context
import android.content.ContextWrapper
import android.content.res.Configuration
import android.graphics.Bitmap
import android.util.TypedValue
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.core.graphics.ColorUtils
import com.workpasshub.android.ui.*
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/** Theme settings use the real SharedPreferences store; no account or network fixture is needed. */
@RunWith(AndroidJUnit4::class)
class AppearanceSettingsTest {
    @get:Rule val compose = createComposeRule()
    private val context get() = InstrumentationRegistry.getInstrumentation().targetContext
    private val prefs get() = context.getSharedPreferences(ThemePreferences.FILE_NAME, Context.MODE_PRIVATE)
    private var previous: String? = null
    private val systemDark = mutableStateOf(false)
    private var displayed: AppearanceState? = null
    private var surface: Color? = null
    private var nativeContext: Context? = null

    @Before fun isolateAppearance() {
        previous = prefs.getString(ThemePreferences.MODE_KEY, null)
        assertTrue(prefs.edit().remove(ThemePreferences.MODE_KEY).commit())
    }

    @After fun restoreAppearance() {
        assertTrue(prefs.edit().putString(ThemePreferences.MODE_KEY, previous).commit())
    }

    private fun content() {
        val initial = Configuration(context.resources.configuration)
        compose.setContent {
            val config = Configuration(initial).apply {
                uiMode = (uiMode and Configuration.UI_MODE_NIGHT_MASK.inv()) or
                    if (systemDark.value) Configuration.UI_MODE_NIGHT_YES else Configuration.UI_MODE_NIGHT_NO
            }
            CompositionLocalProvider(LocalConfiguration provides config) {
                WorkPassTheme {
                    displayed = LocalAppearance.current
                    surface = MaterialTheme.colorScheme.surface
                    nativeContext = LocalContext.current
                    Surface(Modifier.fillMaxSize()) {
                        Column(Modifier.padding(24.dp)) { AppearanceSettings() }
                    }
                }
            }
        }
    }

    @Test fun selectedModePersistsWhenTheSettingsStoreIsRecreated() {
        ThemePreferences(context).use { store ->
            assertEquals(ThemeMode.SYSTEM, store.mode.value)
            store.select(ThemeMode.DARK)
        }
        ThemePreferences(context).use { store ->
            assertEquals(ThemeMode.DARK, store.mode.value)
            store.select(ThemeMode.LIGHT)
        }
        ThemePreferences(context).use { store ->
            assertEquals(ThemeMode.LIGHT, store.mode.value)
            store.select(ThemeMode.SYSTEM)
        }
        ThemePreferences(context).use { assertEquals(ThemeMode.SYSTEM, it.mode.value) }
    }

    @Test fun settingsOfferThreeAccessibleChoicesAndApplyImmediately() {
        content()
        compose.onNodeWithTag("appearance-settings").performClick()
        compose.onNodeWithTag("appearance-option-system").assertIsSelected()
        compose.onNodeWithTag("appearance-option-dark").performClick().assertIsSelected()
        compose.runOnIdle {
            assertEquals(ThemeMode.DARK, displayed!!.mode)
            assertTrue(displayed!!.isDark)
            assertEquals(Color(0xFF182630), surface)
            assertEquals("dark", prefs.getString(ThemePreferences.MODE_KEY, null))
        }
        compose.onNodeWithTag("appearance-option-light").performClick().assertIsSelected()
        compose.runOnIdle {
            assertFalse(displayed!!.isDark)
            assertEquals(Color.White, surface)
        }
        compose.onNodeWithTag("appearance-done").performClick()
        compose.onNodeWithTag("appearance-option-system").assertDoesNotExist()
        compose.onNodeWithTag("appearance-settings").performClick()
        compose.onNodeWithTag("appearance-option-light").assertIsSelected()
    }

    @Test fun followingSystemRespondsToConfigurationAndExplicitChoiceStaysFixed() {
        content()
        compose.runOnIdle { assertFalse(displayed!!.isDark); systemDark.value = true }
        compose.runOnIdle { assertTrue(displayed!!.isDark) }
        compose.onNodeWithTag("appearance-settings").performClick()
        compose.onNodeWithTag("appearance-option-light").performClick()
        compose.runOnIdle { assertFalse(displayed!!.isDark); systemDark.value = false }
        compose.runOnIdle { assertFalse(displayed!!.isDark); systemDark.value = true }
        compose.runOnIdle { assertFalse(displayed!!.isDark) }
        compose.onNodeWithTag("appearance-option-system").performClick()
        compose.runOnIdle { assertTrue(displayed!!.isDark); systemDark.value = false }
        compose.runOnIdle { assertFalse(displayed!!.isDark) }
    }

    @Test fun insetFeatureSurfacesKeepTheSelectedBackgroundBehindSystemBars() {
        var appearance: AppearanceState? = null
        var background: Color? = null
        compose.setContent {
            WorkPassTheme {
                appearance = LocalAppearance.current
                background = MaterialTheme.colorScheme.background
                Surface(Modifier.fillMaxSize().padding(32.dp)) { }
            }
        }
        listOf(ThemeMode.DARK, ThemeMode.LIGHT).forEach { mode ->
            compose.runOnIdle { appearance!!.select(mode) }
            compose.waitUntil { appearance?.mode == mode }
            val pixel = compose.onRoot().captureToImage().toPixelMap()[2, 2]
            assertEquals("The inset must use the selected theme background", background, pixel)
        }
    }

    @Test fun nativeDateAndTimePickersFollowTheSelectedThemeAndKeepActivityContext() {
        content()
        listOf("light", "dark").forEach { mode ->
            compose.onNodeWithTag("appearance-settings").performClick()
            compose.onNodeWithTag("appearance-option-$mode").performClick()
            compose.onNodeWithTag("appearance-done").performClick()
            lateinit var date: DatePickerDialog
            lateinit var time: TimePickerDialog
            compose.runOnIdle {
                val wrapped = nativeContext!!
                var activity: Context = wrapped
                while (activity is ContextWrapper && activity !is Activity) activity = activity.baseContext
                assertTrue("Native dialogs need an Activity-backed context", activity is Activity)
                assertSame(context.applicationContext, wrapped.applicationContext)
                assertEquals(context.resources.configuration.locales, wrapped.resources.configuration.locales)
                date = DatePickerDialog(wrapped, null, 2026, 9, 28)
                time = TimePickerDialog(wrapped, null, 9, 30, true)
                listOf(date.context, time.context).forEach { pickerContext ->
                    val background = TypedValue()
                    assertTrue(pickerContext.theme.resolveAttribute(android.R.attr.colorBackground, background, true))
                    val luminance = ColorUtils.calculateLuminance(background.data)
                    if (mode == "dark") assertTrue("Dark native dialog background", luminance < 0.2)
                    else assertTrue("Light native dialog background", luminance > 0.8)
                }
                date.show()
            }
            try {
                shot("date-$mode")
                compose.runOnIdle { date.dismiss(); time.show() }
                shot("time-$mode")
            } finally { compose.runOnIdle { date.dismiss(); time.dismiss() } }
        }
    }

    private fun shot(name: String) {
        compose.waitForIdle()
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        instrumentation.waitForIdleSync()
        Thread.sleep(250)
        instrumentation.uiAutomation.takeScreenshot().let { bitmap ->
            File(context.getExternalFilesDir(null), "qa-native-theme-$name.png").outputStream()
                .use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
            bitmap.recycle()
        }
    }
}
