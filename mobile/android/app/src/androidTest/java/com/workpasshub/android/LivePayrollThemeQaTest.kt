package com.workpasshub.android

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.text.TextLayoutResult
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.workpasshub.android.i18n.AppLanguage
import com.workpasshub.android.ui.Destination
import com.workpasshub.android.ui.ThemePreferences
import com.workpasshub.android.ui.WorkPassViewModel
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/** Synthetic, read-only fixture; exercises production payroll UI over real localhost HTTP. */
@RunWith(AndroidJUnit4::class)
class LivePayrollThemeQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model get() = compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] }
    private fun tag(name: String) = compose.onNodeWithTag(name)

    private fun titleHasNoClipping(text: String) {
        val node = compose.onNodeWithText(text).assertIsDisplayed().fetchSemanticsNode()
        val action = node.config.getOrNull(SemanticsActions.GetTextLayoutResult)?.action
        val layouts = mutableListOf<TextLayoutResult>()
        assertNotNull("Text layout action missing", action)
        assertTrue(action!!.invoke(layouts))
        assertTrue("Title has no measured layout", layouts.isNotEmpty())
        // Paragraph containers may be wider than their visible text in Compose; use
        // measured line spans, as in NavigationReadabilityTest, rather than intrinsic width.
        for (layout in layouts) {
            val lines = 0 until layout.lineCount
            val width = lines.maxOfOrNull { layout.getLineRight(it) - layout.getLineLeft(it) } ?: 0f
            val clipped = layout.didOverflowHeight || lines.any { layout.isLineEllipsized(it) } || width > layout.size.width + 1f
            assertFalse("Localized title clipped: $text (width=$width, size=${layout.size})", clipped)
        }
    }

    @Test fun publishedPayrollRemainsReadableAcrossLanguagesAndThemes() {
        val app = compose.activity.application as WorkPassApplication
        val originalLanguage = app.languages.currentState().selected
        val prefs = compose.activity.getSharedPreferences(ThemePreferences.FILE_NAME, Context.MODE_PRIVATE)
        val previousMode = prefs.getString(ThemePreferences.MODE_KEY, null)
        try {
            compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
            if (model.tenantLogin.state.value.selected != null) tag("login-change-company").performScrollTo().performClick()
            tag("login-company-search").performTextReplacement(qa.arg("companySearch"))
            compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
            assertFalse(model.tenantLogin.state.value.searchFailed)
            tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
            tag("login-employee-number").performTextReplacement(qa.arg("employeeNumber"))
            tag("login-password").performTextReplacement(qa.arg("password"))
            tag("login-password").performImeAction()
            compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot != null || model.state.value.error != null) }
            assertNull(model.state.value.error)
            val activeModel = model
            compose.runOnIdle { activeModel.navigate(Destination.PAYROLL) }
            compose.waitUntil(90_000) { model.payrollController.state.value?.configuration != null && model.payrollController.state.value?.loading != true }
            compose.runOnIdle { activeModel.payrollController.openExact(qa.arg("period"), "mine", qa.arg("payrollId")) }
            compose.waitUntil(90_000) { (model.payrollController.state.value?.detail != null || model.payrollController.state.value?.error != null) && model.payrollController.state.value?.loading != true }
            assertNull(model.payrollController.state.value!!.error)
            assertEquals(90000L, model.payrollController.state.value!!.detail!!.publishedFinancialSnapshot!!.targetNetCents)
            for (language in listOf(AppLanguage.ENGLISH, AppLanguage.CHINESE, AppLanguage.BURMESE)) {
                compose.activityRule.scenario.onActivity { app.languages.select(language, it) }
                compose.waitUntil(30_000) { app.languages.currentState().effective == language }
                compose.waitUntil(30_000) { compose.onAllNodesWithTag("payroll-detail").fetchSemanticsNodes().isNotEmpty() }
                for (mode in listOf("light", "dark")) {
                    compose.runOnIdle { assertTrue(prefs.edit().putString(ThemePreferences.MODE_KEY, mode).commit()) }
                    compose.waitForIdle()
                    compose.activityRule.scenario.onActivity { activity ->
                        val lightIcons = WindowInsetsControllerCompat(activity.window, activity.window.decorView).isAppearanceLightNavigationBars
                        assertEquals("System navigation icon appearance must follow the app theme", mode == "light", lightIcons)
                    }
                    tag("payroll-detail").performScrollToNode(hasTestTag("published-financial-snapshot"))
                    tag("published-financial-snapshot").assertIsDisplayed()
                    val title = app.languages.localizedContext(compose.activity).getString(R.string.financial_snapshot_title)
                    assertEquals(90000L, model.payrollController.state.value!!.detail!!.publishedFinancialSnapshot!!.targetNetCents)
                    val bmp = InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot()
                    File(compose.activity.getExternalFilesDir(null), "qa-payroll-${language.tag}-$mode.png").outputStream().use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
                    titleHasNoClipping(title)
                    val pixel = bmp.getPixel(8, bmp.height / 2)
                    val lightness = (Color.red(pixel) + Color.green(pixel) + Color.blue(pixel)) / (3.0 * 255)
                    if (mode == "dark") assertTrue("dark background was light: $lightness", lightness < .35)
                    else assertTrue("light background was dark: $lightness", lightness > .75)
                    bmp.recycle()
                }
            }
        } finally {
            compose.activityRule.scenario.onActivity { app.languages.select(originalLanguage, it) }
            if (previousMode == null) prefs.edit().remove(ThemePreferences.MODE_KEY).commit()
            else prefs.edit().putString(ThemePreferences.MODE_KEY, previousMode).commit()
        }
    }
}
