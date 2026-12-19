package com.workpasshub.android

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Surface
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.workpasshub.android.R
import com.workpasshub.android.data.attendance.*
import com.workpasshub.android.location.LocationEvidence
import com.workpasshub.android.ui.*
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Synthetic view-state tests only: no location provider, face image, account, or attendance write. */
@RunWith(AndroidJUnit4::class)
class FaceSitePickerTest {
    @get:Rule val compose = createComposeRule()
    private val state = mutableStateOf(FaceSitePickerState())
    private var continues = 0
    private var refreshes = 0
    private var settings = 0
    private var appSettings = 0
    private fun site(id: String, meters: Double, eligible: Boolean = true) = FaceAttendanceSite(
        id, "QA site $id", AttendanceFence("fence-$id", 1, 1, AttendanceFenceDefinition(id, "QA boundary", 1.3, 103.8, 100.0, 20.0, 30, 5, "required")),
        AttendanceLocationResult(distanceMeters = meters, geometry = if (eligible) "within" else "outside", flags = if (eligible) emptyList() else listOf("location_outside")), eligible,
    )
    private fun content() {
        compose.setContent {
            WorkPassTheme {
                Surface {
                    Column(Modifier.width(320.dp).fillMaxHeight().verticalScroll(rememberScrollState()).padding(16.dp)) {
                        FaceSitePicker(state.value, false, { refreshes++ }, {}, { id -> state.value = state.value.copy(selectedId = id) }, { continues++ }, { settings++ }, { appSettings++ })
                    }
                }
            }
        }
    }

    @Test fun overlapPointsStaySelectableAndOutsidePointCannotReplaceSelection() {
        state.value = FaceSitePickerState(discovery = FaceSiteDiscovery("person", "company_all", 0, 1000,
            listOf(site("near", 10.0), site("overlap", 15.0), site("outside", 200.0, false)), 3, 1, 50, "near"), selectedId = "near")
        content()
        compose.onNodeWithTag("face-site-near").performScrollTo().assertIsSelected()
        compose.onNodeWithTag("face-site-overlap").performScrollTo().performClick().assertIsSelected()
        compose.onNodeWithTag("face-site-outside").performScrollTo().assertIsNotEnabled()
        compose.onNodeWithTag("face-site-continue").performScrollTo().assertIsEnabled().performClick()
        compose.runOnIdle { assertEquals("overlap", state.value.selectedId); assertEquals(1, continues) }
    }

    @Test fun missingBoundaryExplainsHowToMakeAnAllowedSiteUsable() {
        val unfenced = FaceAttendanceSite("unfenced", "QA site without boundary", null,
            AttendanceLocationResult(geometry = "unknown", flags = listOf("fence_not_configured"), disposition = "warning"), false)
        state.value = FaceSitePickerState(discovery = FaceSiteDiscovery("person", "company_all", 0, 1000,
            listOf(unfenced), 1, 1, 50, reasonCodes = listOf("no_compliant_sites", "fence_not_configured")))
        content()
        compose.onNodeWithTag("face-site-unfenced").performScrollTo().assertIsNotEnabled()
        compose.onNodeWithTag("face-site-unfenced-fence-setup-help", useUnmergedTree = true).performScrollTo().assertIsDisplayed()
        compose.onNodeWithTag("face-site-continue").performScrollTo().assertIsNotEnabled()
    }

    @Test fun supportedUnfencedSiteRequiresExplicitSelectionAndShowsReviewHelp() {
        val unfenced = FaceAttendanceSite("unfenced", "QA site without boundary", null,
            AttendanceLocationResult(geometry = "unknown", flags = listOf("fence_not_configured"), disposition = "warning"), false)
        state.value = FaceSitePickerState(discovery = FaceSiteDiscovery("person", "company_all", 0, 1000,
            listOf(unfenced), 1, 1, 50, reasonCodes = listOf("no_compliant_sites", "fence_not_configured"), unfencedFaceReview = true))
        content()
        compose.onNodeWithTag("face-site-continue").performScrollTo().assertIsNotEnabled()
        compose.onNodeWithTag("face-site-unfenced").performScrollTo().assertIsEnabled().performClick()
        compose.onNodeWithTag("face-site-unfenced-fence-setup-help", useUnmergedTree = true).performScrollTo().assertIsDisplayed()
        compose.onNodeWithTag("face-site-continue").performScrollTo().assertIsEnabled()
    }

    @Test fun unusableAdvisoryFenceExplainsReviewOnlyWithServerCapability() {
        val original = site("invalid", 10.0, false)
        val boundary = requireNotNull(original.fence)
        val invalid = original.copy(
            fence = boundary.copy(definition = boundary.definition.copy(mode = "advisory")),
            location = AttendanceLocationResult(geometry = "unknown", flags = listOf("fence_not_configured"), disposition = "warning"),
        )
        state.value = FaceSitePickerState(discovery = FaceSiteDiscovery("person", "company_all", 0, 1000,
            listOf(invalid), 1, 1, 50, reasonCodes = listOf("no_compliant_sites", "fence_not_configured")))
        content()
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        compose.onNodeWithTag("face-site-invalid").performScrollTo().assertIsNotEnabled()
        compose.onNodeWithText(context.getString(R.string.attendance_sites_fence_setup_help)).performScrollTo().assertIsDisplayed()
        compose.runOnIdle { state.value = state.value.copy(discovery = state.value.discovery!!.copy(unfencedFaceReview = true)) }
        compose.onNodeWithTag("face-site-invalid").performScrollTo().assertIsEnabled().performClick()
        compose.onNodeWithText(context.getString(R.string.attendance_sites_unfenced_review_help)).performScrollTo().assertIsDisplayed()
        compose.onNodeWithTag("face-site-continue").performScrollTo().assertIsEnabled()
    }

    @Test fun explicitEmptyAuthorizationOffersRefreshWithoutAnyContinue() {
        state.value = FaceSitePickerState(discovery = FaceSiteDiscovery("person", "selected", 2, 1000, emptyList(), 0, 1, 50, reasonCodes = listOf("no_authorized_sites")))
        content()
        compose.onNodeWithTag("face-site-continue").performScrollTo().assertIsNotEnabled()
        compose.onNodeWithTag("face-site-refresh").performScrollTo().performClick()
        compose.runOnIdle { assertEquals(1, refreshes); assertEquals(0, continues) }
    }

    @Test fun advisoryWarningIsVisibleAndRequiresAnExplicitChoice() {
        val original = site("advisory", 200.0, false)
        val boundary = requireNotNull(original.fence)
        val advisory = original.copy(fence = boundary.copy(definition = boundary.definition.copy(mode = "advisory")),
            location = original.location.copy(disposition = "warning"))
        val missing = advisory.copy(id = "missing", fence = null)
        state.value = FaceSitePickerState(discovery = FaceSiteDiscovery("person", "selected", 2, 1000,
            listOf(advisory, missing), 2, 1, 50, reasonCodes = listOf("no_compliant_sites")))
        content()
        compose.onNodeWithTag("face-site-continue").performScrollTo().assertIsNotEnabled()
        compose.onNodeWithTag("face-site-advisory").performScrollTo().assertIsNotSelected().assertIsEnabled()
        compose.onNodeWithTag("face-site-advisory-flag-location_outside", useUnmergedTree = true).performScrollTo().assertIsDisplayed()
        compose.onNodeWithTag("face-site-advisory").performScrollTo().performClick().assertIsSelected()
        compose.onNodeWithTag("face-site-missing").performScrollTo().assertIsNotEnabled()
        compose.onNodeWithTag("face-site-continue").performScrollTo().assertIsEnabled().performClick()
        compose.runOnIdle { assertNull(state.value.discovery?.recommendedSiteId); assertEquals("advisory", state.value.selectedId); assertEquals(1, continues) }
    }

    @Test fun deniedLocationCannotImplyAnEligiblePoint() {
        state.value = FaceSitePickerState(location = LocationEvidence("denied", "denied", 1000, 1000, null),
            discovery = FaceSiteDiscovery("person", "company_all", 0, 1000,
                listOf(site("point", 10.0, false).copy(location = AttendanceLocationResult(flags = listOf("location_denied")))), 1, 1, 50, reasonCodes = listOf("no_compliant_sites")))
        content()
        compose.onNodeWithTag("face-site-point").performScrollTo().assertIsNotEnabled()
        compose.onNodeWithTag("face-site-continue").performScrollTo().assertIsNotEnabled()
        compose.onNodeWithTag("face-site-location-settings").assertDoesNotExist()
        compose.onNodeWithTag("face-site-app-settings").performScrollTo().performClick()
        compose.onNodeWithTag("face-site-refresh").performScrollTo().performClick()
        compose.runOnIdle { assertEquals(0, continues); assertEquals(1, appSettings); assertEquals(0, settings); assertEquals(1, refreshes) }
    }

    @Test fun disabledLocationOpensDeviceLocationSettings() {
        state.value = FaceSitePickerState(location = LocationEvidence("disabled", "disabled", 1000, 1000, null))
        content()
        compose.onNodeWithTag("face-site-app-settings").assertDoesNotExist()
        compose.onNodeWithTag("face-site-location-settings").performScrollTo().performClick()
        compose.runOnIdle { assertEquals(1, settings); assertEquals(0, appSettings); assertEquals(0, continues) }
    }

    @Test fun originalClockOutSiteIsFixedAndNeverOffersAnAlternativeSite() {
        state.value = FaceSitePickerState(fixedClockOutSite = AttendanceSite("original", "QA original site"), selectedId = "original")
        content()
        compose.onNodeWithTag("face-clock-out-site").performScrollTo().assertIsDisplayed()
        compose.onNodeWithTag("face-site-more").assertDoesNotExist()
        compose.onNodeWithTag("face-site-continue").performScrollTo().assertIsEnabled()
        compose.runOnIdle { assertEquals("original", state.value.selectedId) }
    }

    @Test fun legacyServerKeepsFirstPageSelectionAndExplainsUnavailablePages() {
        state.value = FaceSitePickerState(discovery = FaceSiteDiscovery("person", "company_all", 0, 1000,
            listOf(site("near", 10.0)), 2, 1, 1, "near"), selectedId = "near")
        content()
        val notice = InstrumentationRegistry.getInstrumentation().targetContext.getString(R.string.attendance_sites_server_upgrade)
        compose.onNodeWithText(notice).performScrollTo().assertIsDisplayed()
        compose.onNodeWithTag("face-site-more").performScrollTo().assertIsNotEnabled()
        compose.onNodeWithTag("face-site-continue").performScrollTo().assertIsEnabled()
        compose.runOnIdle { assertEquals("near", state.value.selectedId) }
    }

    @Test fun currentServerAllowsLoadingFurtherPages() {
        state.value = FaceSitePickerState(discovery = FaceSiteDiscovery("person", "company_all", 0, 1000,
            listOf(site("near", 10.0)), 2, 1, 1, "near", snapshot = "a".repeat(64)), selectedId = "near")
        content()
        compose.onNodeWithTag("face-site-more").performScrollTo().assertIsEnabled()
    }
}
