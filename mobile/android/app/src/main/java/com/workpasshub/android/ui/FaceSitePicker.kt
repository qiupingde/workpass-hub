package com.workpasshub.android.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import com.workpasshub.android.R
import com.workpasshub.android.data.attendance.*
import com.workpasshub.android.i18n.AppLanguageRuntime
import com.workpasshub.android.i18n.inlineText
import com.workpasshub.android.location.LocationEvidence
import java.text.NumberFormat
import java.util.Locale

data class FaceSitePickerState(
    val loading: Boolean = false,
    val discovery: FaceSiteDiscovery? = null,
    val location: LocationEvidence? = null,
    val selectedId: String? = null,
    val fixedClockOutSite: AttendanceSite? = null,
    val selectionExpired: Boolean = false,
) {
    val selected: FaceAttendanceSite? get() = discovery?.items?.singleOrNull { it.id == selectedId }
    val canContinue: Boolean get() = !loading && (fixedClockOutSite?.id?.let { it == selectedId } == true || selected?.let { discovery?.canSelect(it) } == true)
}

/** No location is collected here; the host invokes the one-shot reader after permission results. */
@Composable internal fun FaceSitePicker(
    state: FaceSitePickerState, busy: Boolean, refresh: () -> Unit, more: () -> Unit,
    select: (String) -> Unit, continueToCamera: () -> Unit, openLocationSettings: () -> Unit, openAppSettings: () -> Unit,
) {
    val uriHandler = LocalUriHandler.current
    Column(Modifier.fillMaxWidth().testTag("face-site-picker"), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Text(stringResource(R.string.attendance_sites_nearby), style = MaterialTheme.typography.headlineSmall)
        Text(stringResource(R.string.attendance_sites_separate_checks), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        if (state.loading) LinearProgressIndicator(Modifier.fillMaxWidth().testTag("face-site-loading"))
        when (state.location?.status) {
            "disabled" -> {
                Notice(stringResource(R.string.attendance_sites_location_disabled))
                OutlinedButton(onClick = openLocationSettings, enabled = !busy, modifier = Modifier.testTag("face-site-location-settings")) { Text(stringResource(R.string.open_settings)) }
            }
            "timeout" -> Notice(stringResource(R.string.attendance_sites_location_timeout))
            "denied" -> {
                Notice(stringResource(R.string.attendance_sites_permission_help))
                OutlinedButton(onClick = openAppSettings, enabled = !busy, modifier = Modifier.testTag("face-site-app-settings")) { Text(stringResource(R.string.open_settings)) }
            }
            "invalid", "unavailable" -> Notice(attendanceLabel("location_unavailable"))
        }
        if (state.selectionExpired) Notice(stringResource(R.string.attendance_sites_selected_unavailable))
        state.fixedClockOutSite?.let { site ->
            Notice(stringResource(R.string.attendance_sites_fixed_clock_out))
            Card(Modifier.fillMaxWidth().testTag("face-clock-out-site")) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(site.name, style = MaterialTheme.typography.titleMedium)
                    Text(stringResource(R.string.attendance_sites_distance_unknown))
                    Text(attendanceLabel(site.fence?.definition?.mode ?: "fence_not_configured"))
                }
            }
        }
        state.discovery?.let { result ->
            if (result.total == 0) Notice(stringResource(R.string.attendance_sites_no_authorized))
            else if (result.reasonCodes.contains("no_compliant_sites")) Notice(stringResource(R.string.attendance_sites_no_compliant))
            result.reasonCodes.filter { it !in setOf("no_authorized_sites", "no_compliant_sites") }.distinct().forEach { Notice(attendanceLabel(it)) }
            Column(Modifier.selectableGroup(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                result.items.forEach { site ->
                    val selected = site.id == state.selectedId
                    Card(
                        modifier = Modifier.fillMaxWidth().testTag("face-site-${site.id}")
                            .selectable(selected, enabled = !busy && result.canSelect(site), role = Role.RadioButton, onClick = { select(site.id) }),
                        colors = CardDefaults.cardColors(containerColor = if (selected) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surface),
                        border = BorderStroke(1.dp, if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outlineVariant),
                    ) {
                        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                RadioButton(selected, onClick = null, enabled = !busy && result.canSelect(site))
                                Text(site.name, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
                            }
                            if (site.address.isNotBlank()) Text(site.address, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            site.mapPoint?.let { point ->
                                TextButton(
                                    onClick = { runCatching { uriHandler.openUri(siteMapUri(site.name, point)) } },
                                    modifier = Modifier.testTag("face-site-${site.id}-map"),
                                ) { Text(stringResource(R.string.attendance_sites_open_map)) }
                            }
                            if (site.id == result.recommendedSiteId && site.canRecommend) Text(stringResource(R.string.attendance_sites_recommended), color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelLarge)
                            Text(site.location.distanceMeters?.let { inlineText(R.string.inline_distance_9fa93e04) + distanceMeters(it) }
                                ?: stringResource(R.string.attendance_sites_distance_unknown))
                            Text(attendanceLabel(if (site.fence == null) "fence_not_configured" else site.location.geometry))
                            site.fence?.let { Text(attendanceLabel(it.definition.mode), style = MaterialTheme.typography.bodySmall) }
                            site.location.flags.distinct().forEach { Text(attendanceLabel(it), Modifier.testTag("face-site-${site.id}-flag-$it"), color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium) }
                            if ("fence_not_configured" in site.location.flags) {
                                Text(stringResource(if (result.canSelect(site)) R.string.attendance_sites_unfenced_review_help else R.string.attendance_sites_fence_setup_help), Modifier.testTag("face-site-${site.id}-fence-setup-help"), style = MaterialTheme.typography.bodySmall)
                            }
                        }
                    }
                }
            }
            if (result.items.size < result.total) {
                if (result.snapshot == null) Notice(stringResource(R.string.attendance_sites_server_upgrade))
                OutlinedButton(onClick = more, enabled = !busy && !state.loading && result.snapshot != null, modifier = Modifier.fillMaxWidth().testTag("face-site-more")) {
                    Text(stringResource(R.string.attendance_sites_more))
                }
            }
        }
        OutlinedButton(onClick = refresh, enabled = !busy && !state.loading, modifier = Modifier.fillMaxWidth().testTag("face-site-refresh")) { Text(stringResource(R.string.attendance_sites_refresh)) }
        Button(onClick = continueToCamera, enabled = !busy && state.canContinue, modifier = Modifier.fillMaxWidth().testTag("face-site-continue")) { Text(stringResource(R.string.attendance_sites_continue)) }
    }
}

private fun distanceMeters(value: Double): String = NumberFormat.getNumberInstance(Locale.forLanguageTag(AppLanguageRuntime.currentTag())).apply {
    maximumFractionDigits = 1
}.format(value) + " m"
