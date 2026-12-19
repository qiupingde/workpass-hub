package com.workpasshub.android

import android.content.res.Configuration
import android.graphics.Bitmap
import androidx.compose.foundation.layout.requiredWidth
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.workpasshub.android.ui.Destination
import com.workpasshub.android.ui.WorkPassTheme
import com.workpasshub.android.ui.WorkspaceBottomNavigation
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.util.Locale
import org.json.JSONArray
import org.json.JSONObject

/** Native fonts and real resources, with no account, API, saved preference or device-setting changes. */
@RunWith(AndroidJUnit4::class)
class NavigationReadabilityTest {
    @get:Rule val compose = createComposeRule()
    private val languages = listOf("en", "zh", "bn", "ms", "th", "hi", "my", "ta")
    private val employeeTabs = listOf(Destination.HOME, Destination.TIME, Destination.LEAVE, Destination.PAYROLL, Destination.PROFILE)
    private val claimsTabs = listOf(Destination.HOME, Destination.TIME, Destination.CLAIMS, Destination.LEAVE, Destination.PROFILE)
    private val managerTabs = listOf(Destination.HOME, Destination.TIME, Destination.PEOPLE, Destination.LEAVE, Destination.PROFILE)
    private data class Scene(val language: String, val tabs: List<Destination>)
    private fun labelIds(destination: Destination): Pair<Int, Int> = when (destination) {
        Destination.HOME -> R.string.home to R.string.home
        Destination.TIME -> R.string.nav_time_short to R.string.time
        Destination.PEOPLE -> R.string.nav_people_short to R.string.people
        Destination.LEAVE -> R.string.nav_leave_short to R.string.leave
        Destination.PAYROLL -> R.string.nav_payroll_short to R.string.payroll
        Destination.CLAIMS -> R.string.nav_claims_short to R.string.claim_copy_0
        Destination.PROFILE -> R.string.nav_profile_short to R.string.profile
        Destination.INBOX -> R.string.inbox to R.string.inbox
    }

    private fun verifyAllLanguages(widthDp: Int, fontScale: Float) {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val scene = mutableStateOf(Scene("en", employeeTabs))
        compose.setContent {
            val current = scene.value
            val configuration = remember(current.language) {
                Configuration(context.resources.configuration).apply {
                    setLocale(Locale.forLanguageTag(current.language))
                    screenWidthDp = widthDp
                    this.fontScale = fontScale
                }
            }
            val localizedContext = remember(configuration) { context.createConfigurationContext(configuration) }
            val density = Density(LocalDensity.current.density, fontScale)
            CompositionLocalProvider(
                LocalContext provides localizedContext,
                LocalConfiguration provides configuration,
                LocalDensity provides density,
            ) {
                WorkPassTheme {
                    // requiredWidth also measures 411dp faithfully on a physically narrower test display.
                    WorkspaceBottomNavigation(current.tabs, Destination.HOME, false, {},
                        Modifier.requiredWidth(widthDp.dp).testTag("navigation-readability-bar"))
                }
            }
        }
        val failures = mutableListOf<String>()
        for (language in languages) for (tabs in listOf(employeeTabs, managerTabs, claimsTabs)) {
            compose.runOnIdle { scene.value = Scene(language, tabs) }
            compose.waitForIdle()
            compose.onNodeWithTag("navigation-readability-bar").assertWidthIsEqualTo(widthDp.dp)
            val resources = context.createConfigurationContext(Configuration(context.resources.configuration).apply {
                setLocale(Locale.forLanguageTag(language))
            }).resources
            val sceneMeasurements = mutableListOf<String>()
            val sceneFailureStart = failures.size
            for (destination in tabs) {
                val tag = destination.name.lowercase(Locale.ROOT)
                val (shortId, fullId) = labelIds(destination)
                val shortLabel = resources.getString(shortId)
                val fullLabel = resources.getString(fullId)
                val item = compose.onNodeWithTag("nav-$tag").assertContentDescriptionEquals(fullLabel).assertHasClickAction()
                val label = compose.onNodeWithTag("nav-label-$tag", useUnmergedTree = true)
                label.assertTextEquals(shortLabel)
                val layouts = mutableListOf<TextLayoutResult>()
                label.performSemanticsAction(SemanticsActions.GetTextLayoutResult) { action -> assertTrue(action(layouts)) }
                val layout = layouts.single()
                assertEquals("Navigation typography must retain production font size", 13.sp, layout.layoutInput.style.fontSize)
                assertEquals(fontScale, layout.layoutInput.density.fontScale, 0.001f)
                val lines = 0 until layout.lineCount
                val ellipsized = lines.any { layout.isLineEllipsized(it) }
                val widestLine = lines.maxOfOrNull { layout.getLineRight(it) - layout.getLineLeft(it) } ?: 0f
                val widthExcess = maxOf(0f, widestLine - layout.size.width)
                // Intrinsic measurement can retain a wider paragraph container and centered
                // line offsets. Compare rendered line spans, allowing one physical pixel for
                // IntSize rounding; actual ellipsis and height overflow always fail.
                val textOverflow = ellipsized || layout.didOverflowHeight || widthExcess > 1f
                val itemBounds = item.getUnclippedBoundsInRoot()
                val labelBounds = label.getUnclippedBoundsInRoot()
                val iconBounds = compose.onNodeWithTag("nav-icon-$tag", useUnmergedTree = true).getUnclippedBoundsInRoot()
                val tolerance = 1f / layout.layoutInput.density.density
                val labelInside = labelBounds.left.value >= itemBounds.left.value - tolerance &&
                    labelBounds.right.value <= itemBounds.right.value + tolerance &&
                    labelBounds.top.value >= itemBounds.top.value - tolerance &&
                    labelBounds.bottom.value <= itemBounds.bottom.value + tolerance
                val iconInside = iconBounds.left.value >= itemBounds.left.value - tolerance &&
                    iconBounds.right.value <= itemBounds.right.value + tolerance &&
                    iconBounds.top.value >= itemBounds.top.value - tolerance &&
                    iconBounds.bottom.value <= itemBounds.bottom.value + tolerance
                val separated = iconBounds.bottom.value <= labelBounds.top.value + tolerance
                val lineBounds = lines.joinToString { line ->
                    "$line:[${layout.getLineLeft(line)},${layout.getLineTop(line)},${layout.getLineRight(line)},${layout.getLineBottom(line)}]"
                }
                val measurement = "$language/$widthDp dp/$fontScale/${destination.name}: '$shortLabel', " +
                    "size=${layout.size}, paragraph=${layout.multiParagraph.width}x${layout.multiParagraph.height}, " +
                    "lineBounds=$lineBounds, widestLinePx=$widestLine, widthExcessPx=$widthExcess, ellipsis=$ellipsized, " +
                    "widthOverflow=${layout.didOverflowWidth}, heightOverflow=${layout.didOverflowHeight}, " +
                    "item=$itemBounds, icon=$iconBounds, label=$labelBounds, labelInside=$labelInside, iconInside=$iconInside, separated=$separated"
                sceneMeasurements += measurement
                if (textOverflow || !labelInside || !iconInside || !separated) failures += measurement
            }
            if (widthDp == 320 && language in setOf("ms", "ta")) {
                val tabSet = if (tabs == employeeTabs) "employee" else "manager"
                val prefix = "qa-navigation-compact-$language-$tabSet"
                val bitmap = compose.onNodeWithTag("navigation-readability-bar").captureToImage().asAndroidBitmap()
                try {
                    File(context.getExternalFilesDir(null), "$prefix.png").outputStream().use {
                        assertTrue(bitmap.compress(Bitmap.CompressFormat.PNG, 100, it))
                    }
                } finally { bitmap.recycle() }
                val evidence = JSONObject().put("scope", "Offline native navigation candidate only; no authentication, API or business writes")
                    .put("widthDp", widthDp).put("fontScale", fontScale).put("language", language).put("tabSet", tabSet)
                    .put("layoutPassed", failures.size == sceneFailureStart).put("measurements", JSONArray(sceneMeasurements))
                File(context.getExternalFilesDir(null), "$prefix.json").writeText(evidence.toString())
            }
        }
        assertTrue("Navigation text must be fully visible:\n${failures.joinToString("\n")}", failures.isEmpty())
    }

    @Test fun compact320DpAt130PercentHasNoEllipsisAndKeepsFullAccessibleNames() = verifyAllLanguages(320, 1.3f)
    @Test fun standard393DpHasNoEllipsisAndKeepsFullAccessibleNames() = verifyAllLanguages(393, 1f)
    @Test fun standard411DpHasNoEllipsisAndKeepsFullAccessibleNames() = verifyAllLanguages(411, 1f)

    @Test fun selectionClickAndBusyStateRemainAvailable() {
        val selected = mutableStateOf(Destination.PAYROLL)
        val busy = mutableStateOf(false)
        compose.setContent {
            WorkPassTheme { WorkspaceBottomNavigation(managerTabs, selected.value, busy.value, { selected.value = it }) }
        }
        // Payroll is a Home action when the manager's primary navigation already contains five items.
        compose.onNodeWithTag("nav-home").assertIsSelected()
        compose.onNodeWithTag("nav-time").performClick().assertIsSelected()
        compose.runOnIdle { assertEquals(Destination.TIME, selected.value); busy.value = true }
        managerTabs.forEach { destination ->
            compose.onNodeWithTag("nav-${destination.name.lowercase(Locale.ROOT)}").assertIsNotEnabled()
        }
    }
}
