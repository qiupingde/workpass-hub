package com.workpasshub.android.ui

import com.workpasshub.android.R
import com.workpasshub.android.i18n.inlineText

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.ui.res.stringResource
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.workpasshub.android.data.attendanceSchedulePreview
import com.workpasshub.android.data.attendance.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.*

@Composable internal fun AttendanceLocationCard(location: AttendanceLocation, precise: Boolean) {
    Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
        Text(attendanceLabel(location.status))
        if (precise && location.latitude != null && location.longitude != null) Text("${location.latitude}, ${location.longitude}")
        location.accuracyMeters?.let { Text(inlineText(R.string.inline_accuracy_radius_68_confidence_adf015e1) + "$it m") }
        location.ageAtCaptureMs?.let { Text(inlineText(R.string.inline_fix_age_when_captured_168432cc) + "$it ms") }
        location.mockReported?.let { Text(inlineText(R.string.inline_sdk_mock_signal_f192e94a) + if (it) inlineText(R.string.inline_reported_39d3ea6e) else inlineText(R.string.inline_not_reported_not_proof_983fc3c4)) }
    }
}

@Composable internal fun AttendanceAttachments(items: List<AttendanceAttachment>, controller: AttendanceController) {
    val context = LocalContext.current
    var selected by remember(items.map { it.id }) { mutableStateOf<AttendanceAttachment?>(null) }
    val save = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/octet-stream")) { uri ->
        val item = selected; selected = null
        if (uri != null && item != null) controller.download(item) { bytes -> withContext(Dispatchers.IO) { context.contentResolver.openOutputStream(uri)?.use { it.write(bytes) } ?: throw IllegalArgumentException("request_failed") } }
    }
    items.forEach { item -> Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
        Text("${item.filename} · ${item.size} B", Modifier.weight(1f), style = MaterialTheme.typography.bodySmall)
        if (item.canDownload) TextButton(onClick = { selected = item; save.launch(item.filename) }) { Text(inlineText(R.string.inline_save_ec8e6d58)) }
    } }
}

internal fun attendanceSiteLabel(id: String, event: AttendanceEvent, sites: List<AttendanceSite>): String? =
    if (id == event.siteId && event.siteName.isNotBlank()) event.siteName
    else sites.firstOrNull { it.id == id }?.name?.takeIf { it.isNotBlank() }

@Composable internal fun AttendanceEventDetail(state: AttendanceViewState, controller: AttendanceController) {
    val event = state.event ?: return
    val zone = state.configuration?.timezone ?: "Asia/Singapore"
    LazyColumn(Modifier.testTag("attendance-event-detail"), contentPadding = PaddingValues(20.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        item { Text("${event.personName} · ${attendanceLabel(event.kind)}", style = MaterialTheme.typography.titleLarge); Text(event.siteName + " · " + event.businessDate); Text(attendanceLabel(event.source)); Text(attendanceLabel(event.disposition)) }
        if (hasAttendanceFaceEvidence(event)) item { AttendanceFaceEvidenceCaution(listOf(event)) }
        item { Text(inlineText(R.string.inline_original_evidence_immutable_bcfb2be7), style = MaterialTheme.typography.titleMedium)
            KeyValue(inlineText(R.string.inline_device_captured_558f735f), attendanceTime(event.original?.deviceCapturedAt ?: event.deviceCapturedAt, zone))
            KeyValue(inlineText(R.string.inline_server_received_a2a5fd52), attendanceTime(event.original?.receivedAt ?: event.receivedAt, zone))
            KeyValue(inlineText(R.string.inline_original_action_0d1ce53a), attendanceLabel(event.original?.kind ?: event.kind))
            KeyValue(stringResource(R.string.attendance_original_site), attendanceSiteLabel(event.original?.siteId ?: event.siteId, event, state.sites.items) ?: inlineText(R.string.inline_details_unavailable_within_current_access_bdf8f0d4))
            event.original?.device?.let { Text("${it.platform} · ${it.appVersion.orEmpty()}", style = MaterialTheme.typography.bodySmall) }
        }
        item { Text(inlineText(R.string.inline_effective_view_30fdef84), style = MaterialTheme.typography.titleMedium)
            KeyValue(inlineText(R.string.inline_effective_time_e8bea4ff), attendanceTime(if (event.disposition == "accepted") event.effective?.occurredAt ?: event.effectiveAt else null, zone))
            KeyValue(inlineText(R.string.inline_time_authority_5b7ed5c2), attendanceLabel(event.timeAuthority))
            event.effective?.let { KeyValue(inlineText(R.string.inline_effective_action_d66ad3ba), attendanceLabel(it.kind)); KeyValue(stringResource(R.string.attendance_effective_site), attendanceSiteLabel(it.siteId, event, state.sites.items) ?: inlineText(R.string.inline_details_unavailable_within_current_access_bdf8f0d4)); if (it.excluded) Notice(inlineText(R.string.inline_excluded_from_effective_evidence_original_79b037fc)); it.correctionId?.let { id -> TextButton(onClick = { controller.correction(id); controller.backDetail() }) { Text(inlineText(R.string.inline_correction_4723fefa)) } } }
        }
        item { DetailSection(stringResource(R.string.attendance_reference_details), modifier = Modifier.testTag("attendance-event-references")) {
            Text(event.id, style = MaterialTheme.typography.bodySmall)
            KeyValue(inlineText(R.string.inline_original_site_id_da159c5a), event.original?.siteId ?: event.siteId)
            event.effective?.let { KeyValue(inlineText(R.string.inline_effective_site_id_06bca3cc), it.siteId) }
            event.effective?.correctionId?.let { Text(inlineText(R.string.inline_correction_4723fefa) + it, style = MaterialTheme.typography.bodySmall) }
        } }
        item { Text(stringResource(R.string.attendance_capture_location_assessment), style = MaterialTheme.typography.titleMedium, modifier = Modifier.testTag("attendance-capture-location-assessment")); Text(attendanceLabel(event.location.geometry)); Text(attendanceLocationDispositionResource(event.location.disposition)?.let { stringResource(it) } ?: attendanceLabel(event.location.disposition), modifier = Modifier.testTag("attendance-location-disposition")); event.location.distanceMeters?.let { Text(inlineText(R.string.inline_distance_9fa93e04) + "$it m") }; event.location.flags.forEach { Text(attendanceLabel(it)) }
            event.original?.location?.let { AttendanceLocationCard(it, event.canReadPreciseLocation) }
            if (!event.canReadPreciseLocation) Notice(inlineText(R.string.inline_precise_location_is_not_authorized_for_thi_9ffe5b62))
            Text(inlineText(R.string.inline_identity_verification_69f79017) + if (event.faceVerified) inlineText(R.string.inline_server_face_match_recorded_54a77c18) else inlineText(R.string.inline_not_face_verified_01260302))
            if (hasAttendanceFaceEvidence(event)) Box(Modifier.testTag("attendance-liveness-result")) { KeyValue(stringResource(R.string.attendance_liveness_result), stringResource(attendanceLivenessResource(event.livenessStatus))) }
        }
        if (event.reasonCodes.isNotEmpty()) item { Text(stringResource(R.string.attendance_recorded_reasons), style = MaterialTheme.typography.titleMedium, modifier = Modifier.testTag("attendance-recorded-reasons")) }
        event.reasonCodes.forEach { code -> item { Notice(attendanceLabel(code)) } }
        if (event.attachments.isNotEmpty()) item { AttendanceAttachments(event.attachments, controller) }
        if (event.canRequestCorrection) item { Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            listOf("replace_event", "exclude_event", "accept_evidence").forEach { op -> OutlinedButton(onClick = { controller.correctEvent(event, op) }, enabled = !state.loading, modifier = Modifier.fillMaxWidth().testTag("attendance-correct-$op")) { Text(attendanceLabel(op)) } }
        } }
    }
}

@Composable internal fun AttendanceDayDetail(state: AttendanceViewState, controller: AttendanceController, model: WorkPassViewModel) {
    val day = state.day ?: return
    var early by remember(day.businessDate) { mutableStateOf(false) }
    var late by remember(day.businessDate) { mutableStateOf(false) }
    var reason by remember(day.businessDate) { mutableStateOf("") }
    val result = state.calculation
    LazyColumn(Modifier.testTag("attendance-day-detail"), contentPadding = PaddingValues(20.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        item { Text("${day.personName} · ${day.businessDate}", style = MaterialTheme.typography.titleLarge); Text(attendanceLabel(day.status)); Text(day.timezone)
            listOf(inlineText(R.string.inline_observed_minutes_abcc663d) to day.actualMinutes, inlineText(R.string.inline_expected_minutes_8ceecbe2) to day.expectedMinutes, inlineText(R.string.inline_late_minutes_043d0a9e) to day.lateMinutes, inlineText(R.string.inline_early_departure_minutes_6c732ef9) to day.earlyDepartureMinutes, inlineText(R.string.inline_short_minutes_0b5745dd) to day.shortMinutes).forEach { (label, value) -> KeyValue(label, value?.toString() ?: "—") }
            if (day.employmentInScope == false) Notice(stringResource(R.string.attendance_outside_employment))
            day.anomalyCodes.forEach { Notice(attendanceLabel(it)) }
        }
        item { com.workpasshub.android.ui.roster.RosterSummary(day.scheduleSource, day.dayControl) }
        if (day.status != "outside_scope" && (day.scheduleSource != null || day.dayControl != null)) item {
            OutlinedButton(onClick = { model.rosterController.openDay(day.personId, day.businessDate) }, enabled = !state.loading, modifier = Modifier.testTag("attendance-roster")) { Text(inlineText(R.string.inline_schedule_source_and_history_cb9fc5c2)) }
        }
        if (day.latestCalculationId != null) item {
            OutlinedButton(onClick = { controller.openSavedCalculation(day) }, enabled = !state.loading, modifier = Modifier.testTag("attendance-saved-calculation")) { Text(inlineText(R.string.inline_open_latest_saved_calculation_1e3fe5e3)) }
        }
        if (day.canRequestCorrection && day.sourceFingerprint != null) item { Button(onClick = { controller.beginCorrection(day) }, enabled = !state.loading, modifier = Modifier.testTag("attendance-new-correction")) { Text(inlineText(R.string.inline_request_correction_missing_punch_4c74e740)) } }
        if (day.canCreatePlaceholder || day.canCancelPlaceholder) item { OutlinedTextField(reason, { reason = it.take(1000) }, label = { Text(inlineText(R.string.inline_placeholder_reason_48a9a346)) }, modifier = Modifier.fillMaxWidth()); OutlinedButton(onClick = { controller.placeholder(day, day.canCancelPlaceholder, reason) }, enabled = !state.loading && reason.isNotBlank()) { Text(if (day.canCancelPlaceholder) inlineText(R.string.inline_cancel_placeholder_a9c5b8e0) else inlineText(R.string.inline_create_pending_date_15d6b190)) } }
        item { Notice(inlineText(R.string.inline_calculation_uses_effective_server_evidence_8ca6ce28))
            Row { Checkbox(early, { early = it }, enabled = !state.loading); Text(inlineText(R.string.inline_confirm_early_overtime_for_preview_3fe1bc9b), modifier = Modifier.padding(top = 12.dp)) }
            Row { Checkbox(late, { late = it }, enabled = !state.loading); Text(inlineText(R.string.inline_confirm_late_overtime_for_preview_dbaa2b6f), modifier = Modifier.padding(top = 12.dp)) }
            Button(onClick = { controller.calculate(day, early, late) }, enabled = !state.loading, modifier = Modifier.testTag("attendance-calculate")) { Text(inlineText(R.string.inline_calculate_from_evidence_e0a0fb67)) }
        }
        if (result != null) {
            val metadata = attendanceJson.decodeFromJsonElement<AttendanceCalculationMetadata>(result)
            if (metadata.id != null) item {
                Text(inlineText(R.string.inline_saved_calculation_result_at_save_time_90b3b4c2), style = MaterialTheme.typography.titleMedium)
                metadata.sourceCurrent?.let { current -> Notice(if (current) inlineText(R.string.inline_source_evidence_is_still_current_808afe40) else inlineText(R.string.inline_source_evidence_has_changed_recalculate_be_e347250d)) }
            }
            val preview = runCatching { attendanceSchedulePreview(result) }.getOrNull()
            item { result["elapsedMinutes"]?.let { Text(inlineText(R.string.inline_utc_elapsed_minutes_c67fe26a) + if (it is JsonNull) "—" else it.jsonPrimitive.content) }; preview?.let { SchedulePreviewCard(it, historical = metadata.id != null) } ?: Notice(inlineText(R.string.inline_calculation_details_unavailable_425f623a)) }
            if (result["canSave"]?.jsonPrimitive?.booleanOrNull == true) item { Button(onClick = { controller.saveCalculation() }, enabled = !state.loading) { Text(inlineText(R.string.inline_save_evidence_calculation_05edf806)) } }
            if (result["id"] !is JsonNull && result["id"] != null && result["canCreateDrafts"]?.jsonPrimitive?.booleanOrNull == true) item { OutlinedButton(onClick = { controller.saveCalculation(drafts = true) }, enabled = !state.loading) { Text(inlineText(R.string.inline_create_timesheet_drafts_b056ae50)) }; Notice(inlineText(R.string.inline_drafts_still_require_the_normal_submission_5d4f6b09)) }
        }
    }
}
