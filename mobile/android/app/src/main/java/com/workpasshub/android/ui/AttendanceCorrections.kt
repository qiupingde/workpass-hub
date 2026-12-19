package com.workpasshub.android.ui

import com.workpasshub.android.R
import com.workpasshub.android.i18n.inlineText

import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.workpasshub.android.data.attendance.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.*
import java.io.ByteArrayOutputStream
import java.util.UUID

@Composable internal fun AttendanceCorrections(state: AttendanceViewState, controller: AttendanceController) {
    LazyColumn(Modifier.testTag("attendance-corrections"), contentPadding = PaddingValues(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item { Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            FilterChip(state.correctionScope == "mine", { controller.correctionScope("mine") }, label = { Text(inlineText(R.string.inline_my_requests_0a64a409)) }, enabled = !state.loading)
            if (state.configuration?.canReviewCorrections == true || state.corrections.canReview) FilterChip(state.correctionScope == "review", { controller.correctionScope("review") }, label = { Text(inlineText(R.string.inline_to_review_afcd9c66)) }, enabled = !state.loading)
        } }
        if (state.corrections.items.isEmpty()) item { WorkspaceEmptyCard(inlineText(R.string.inline_no_matching_corrections_9fe1bf68)) }
        items(state.corrections.items, key = { it.id }) { item -> Card(Modifier.fillMaxWidth()) { Column(Modifier.padding(16.dp)) {
            Text("${item.personName} · ${item.businessDate}"); Text(attendanceLabel(item.status)); Text(item.reason)
            TextButton(onClick = { controller.correction(item.id) }, enabled = !state.loading, modifier = Modifier.testTag("attendance-correction-${item.id}")) { Text(inlineText(R.string.inline_details_review_3528415e)) }
        } } }
        item { AttendancePager(state.corrections.page, state.corrections.pageSize, state.corrections.total, state.loading, controller::page) }
    }
}

@Composable internal fun AttendanceCorrectionEditor(state: AttendanceViewState, controller: AttendanceController) {
    val draft = state.draft ?: return
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var fileError by remember { mutableStateOf<String?>(null) }
    var fileLoading by remember { mutableStateOf(false) }
    var kind by remember(draft.idempotencyKey) { mutableStateOf(if (state.event != null && draft.operations.isEmpty()) "replace_event" else "add_event") }
    var eventKind by remember(draft.idempotencyKey) { mutableStateOf(state.event?.kind ?: "clock_in") }
    var localTime by remember(draft.idempotencyKey) { mutableStateOf("${draft.businessDate}T09:00") }
    var sessionKey by remember(draft.idempotencyKey) { mutableStateOf(state.event?.sessionKey ?: UUID.randomUUID().toString()) }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) scope.launch {
            fileLoading = true
            try {
                val data = withContext(Dispatchers.IO) {
                    val mime = context.contentResolver.getType(uri) ?: ""
                    require(mime in listOf("image/png", "image/jpeg", "application/pdf"))
                    val filename = context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null } ?: "evidence"
                    val bytes = context.contentResolver.openInputStream(uri)?.use { input ->
                        val output = ByteArrayOutputStream(); val buffer = ByteArray(8192)
                        while (true) { val count = input.read(buffer); if (count < 0) break; require(output.size() + count <= 3145728); output.write(buffer, 0, count) }
                        output.toByteArray()
                    } ?: throw IllegalArgumentException()
                    Triple(filename, mime, bytes)
                }
                // No persisted URI grant or copy: attachments upload online under the current draft generation.
                if (controller.state.value?.draft?.idempotencyKey == draft.idempotencyKey) controller.upload(data.first, data.second, data.third)
            } catch (_: Exception) { fileError = attendanceLabel("attendance_attachment_invalid") }
            finally { fileLoading = false }
        }
    }
    LazyColumn(Modifier.testTag("attendance-correction-editor").imePadding(), contentPadding = PaddingValues(20.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        item { Text(inlineText(R.string.inline_correction_request_161a89a3), style = MaterialTheme.typography.titleLarge); Text(draft.businessDate + " · " + (state.configuration?.timezone ?: "")); Notice(inlineText(R.string.inline_original_evidence_is_preserved_operations_31c72390)) }
        items(draft.operations.indices.toList(), key = { it }) { index -> val op = draft.operations[index]
            Card(Modifier.fillMaxWidth()) { Column(Modifier.padding(12.dp)) { AttendanceOperation(op, state.configuration?.timezone ?: "Asia/Singapore", draft.evidence.ifEmpty { listOfNotNull(state.event) }, state.sites.items); TextButton(onClick = { controller.removeOperation(index) }, enabled = !state.loading) { Text(inlineText(R.string.inline_remove_78190c60)) } } }
        }
        item {
            Text(inlineText(R.string.inline_add_a_requested_change_08432938), style = MaterialTheme.typography.titleMedium)
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                (listOf("add_event", "confirm_not_worked") + if (state.event != null) listOf("replace_event") else emptyList()).forEach { op -> FilterChip(kind == op, { kind = op }, label = { Text(attendanceLabel(op)) }, enabled = !state.loading) }
            }
            if (kind != "confirm_not_worked") {
                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) { listOf("clock_in", "break_start", "break_end", "clock_out").forEach { type -> FilterChip(eventKind == type, { eventKind = type }, label = { Text(attendanceLabel(type)) }, enabled = !state.loading) } }
                OutlinedTextField(localTime, { localTime = it }, label = { Text(inlineText(R.string.inline_company_local_time_yyyy_mm_ddthh_mm_5a197fc9)) }, modifier = Modifier.fillMaxWidth().testTag("attendance-correction-time"), singleLine = true)
                state.sites.items.forEach { site -> FilterChip(state.siteId == site.id, { controller.selectSite(site.id) }, label = { Text(site.name) }, enabled = !state.loading) }
                if (kind == "add_event") {
                    Text(inlineText(R.string.inline_events_in_the_same_work_session_must_share_04af9a40), style = MaterialTheme.typography.bodySmall)
                    OutlinedTextField(sessionKey, { sessionKey = it.take(100) }, label = { Text(inlineText(R.string.inline_session_key_f4937a1c)) }, singleLine = true, modifier = Modifier.fillMaxWidth())
                }
            }
            OutlinedButton(onClick = { controller.addOperation(kind, eventKind, localTime, sessionKey, state.siteId) }, enabled = !state.loading, modifier = Modifier.testTag("attendance-add-operation")) { Text(inlineText(R.string.inline_add_operation_ff535e14)) }
        }
        item { OutlinedTextField(draft.reason, controller::draftReason, label = { Text(inlineText(R.string.inline_reason_required_b8110bc0)) }, minLines = 3, modifier = Modifier.fillMaxWidth().testTag("attendance-correction-reason"), enabled = !state.loading) }
        item { Text(inlineText(R.string.inline_attachments_at_most_3_each_up_to_3_mib_5658eb7b)); draft.attachments.forEach { item -> Row { Text(item.filename, Modifier.weight(1f)); TextButton(onClick = { controller.removeAttachment(item.id) }, enabled = !state.loading) { Text(inlineText(R.string.inline_remove_78190c60)) } } }; OutlinedButton(onClick = { picker.launch(arrayOf("image/png", "image/jpeg", "application/pdf")) }, enabled = !state.loading && !fileLoading && draft.attachments.size < 3, modifier = Modifier.testTag("attendance-attachment")) { Text(inlineText(R.string.inline_choose_and_upload_evidence_2011f1d0)) }; fileError?.let { Text(it, color = MaterialTheme.colorScheme.error) } }
        item { Button(onClick = controller::submitCorrection, enabled = !state.loading && !fileLoading && draft.reason.isNotBlank() && draft.operations.isNotEmpty(), modifier = Modifier.fillMaxWidth().testTag("attendance-submit-correction")) { Text(inlineText(R.string.inline_submit_for_review_003f96fe)) } }
    }
}

@Composable internal fun AttendanceOperation(op: JsonObject, zone: String, events: List<AttendanceEvent>, sites: List<AttendanceSite>, showReferences: Boolean = true) {
    Text(attendanceLabel(op["kind"]?.jsonPrimitive?.content ?: ""))
    op["eventKind"]?.jsonPrimitive?.content?.let { Text(attendanceLabel(it)) }
    op["occurredAt"]?.jsonPrimitive?.longOrNull?.let { Text(attendanceTime(it, zone)) }
    val eventId = op["eventId"]?.jsonPrimitive?.content
    val siteId = op["siteId"]?.jsonPrimitive?.content
    val related = events.firstOrNull { it.id == eventId }
    if (eventId != null) Text(inlineText(R.string.inline_original_event_2aa296d8) + (related?.let { "${attendanceLabel(it.kind)} · ${it.siteName} · ${attendanceTime(it.original?.deviceCapturedAt ?: it.deviceCapturedAt ?: it.receivedAt, zone)}" } ?: inlineText(R.string.inline_details_unavailable_within_current_access_bdf8f0d4)), style = MaterialTheme.typography.bodySmall)
    if (siteId != null) {
        val name = sites.firstOrNull { it.id == siteId }?.name?.takeIf { it.isNotBlank() } ?: events.firstOrNull { it.siteId == siteId }?.siteName?.takeIf { it.isNotBlank() }
        Text(stringResource(R.string.attendance_effective_site) + ": " + (name ?: inlineText(R.string.inline_details_unavailable_within_current_access_bdf8f0d4)), style = MaterialTheme.typography.bodySmall)
    }
    if (showReferences && (eventId != null || siteId != null)) DetailSection(stringResource(R.string.attendance_reference_details), modifier = Modifier.testTag("attendance-operation-references")) {
        eventId?.let { Text(inlineText(R.string.inline_original_event_2aa296d8) + it, style = MaterialTheme.typography.bodySmall) }
        siteId?.let { Text(inlineText(R.string.inline_site_id_fcf49dbb) + it, style = MaterialTheme.typography.bodySmall) }
    }
    op["businessDate"]?.jsonPrimitive?.content?.let { Text(it) }
}

@Composable internal fun AttendanceCorrectionDetail(state: AttendanceViewState, controller: AttendanceController) {
    val item = state.correction ?: return
    val zone = state.configuration?.timezone ?: "Asia/Singapore"
    val reason = if (state.reviewDraftId == item.id && state.reviewDraftVersion == item.version) state.reviewDraftReason else ""
    var confirm by remember(item.id) { mutableStateOf<String?>(null) }
    if (confirm != null) AlertDialog(onDismissRequest = { confirm = null }, title = { Text(attendanceLabel(confirm!!)) }, text = { Text(inlineText(R.string.inline_this_decision_changes_the_effective_attend_5ef3497b)) }, confirmButton = { TextButton(onClick = { controller.decide(item, confirm!!, reason); confirm = null }) { Text(inlineText(R.string.inline_confirm_563fd5ab)) } }, dismissButton = { TextButton(onClick = { confirm = null }) { Text(inlineText(R.string.inline_back_5db5cac5)) } })
    LazyColumn(Modifier.testTag("attendance-correction-detail").imePadding(), contentPadding = PaddingValues(20.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        item { Text("${item.personName} · ${item.businessDate}", style = MaterialTheme.typography.titleLarge); Text(attendanceLabel(item.status)); Text(item.reason); Text("${item.requestedByName} · ${attendanceTime(item.createdAt, zone)}") }
        item { Text(inlineText(R.string.inline_original_evidence_ee725703), style = MaterialTheme.typography.titleMedium) }
        items(item.before, key = { it.id }) { event -> Card(Modifier.fillMaxWidth()) { Column(Modifier.padding(12.dp)) { Text("${attendanceLabel(event.kind)} · ${event.siteName}"); Text(attendanceTime(event.original?.deviceCapturedAt ?: event.deviceCapturedAt, zone)); Text(inlineText(R.string.inline_effective_before_correction_e3d04a39) + attendanceTime(if (event.disposition == "accepted") event.effectiveAt else null, zone)); Text(attendanceLabel(event.disposition)); if (event.canOpen && !state.offline) TextButton(onClick = { controller.detail(event.id) }, enabled = !state.loading, modifier = Modifier.testTag("attendance-correction-open-${event.id}")) { Text(inlineText(R.string.inline_open_server_evidence_621663c3)) } } } }
        item { Text(inlineText(R.string.inline_requested_effective_changes_6a177fd9), style = MaterialTheme.typography.titleMedium) }
        items(item.operations.indices.toList()) { index -> AttendanceOperation(item.operations[index], zone, item.before, state.sites.items, showReferences = false) }
        item { DetailSection(stringResource(R.string.attendance_reference_details), modifier = Modifier.testTag("attendance-correction-references")) {
            Text(item.id, style = MaterialTheme.typography.bodySmall)
            (item.before.map { it.id } + item.operations.mapNotNull { it["eventId"]?.jsonPrimitive?.content }).distinct().forEach { id -> Text(inlineText(R.string.inline_original_event_2aa296d8) + id, style = MaterialTheme.typography.bodySmall) }
            item.operations.mapNotNull { it["siteId"]?.jsonPrimitive?.content }.distinct().forEach { id -> Text(inlineText(R.string.inline_site_id_fcf49dbb) + id, style = MaterialTheme.typography.bodySmall) }
        } }
        if (item.attachments.isNotEmpty()) item { AttendanceAttachments(item.attachments, controller) }
        if (item.before.any(::hasAttendanceFaceEvidence)) item { AttendanceFaceEvidenceCaution(item.before) }
        item { item.blockedReasonCodes.forEach { Notice(attendanceLabel(it)) }; if (item.reviewedAt != null) { Text(inlineText(R.string.inline_review_history_a5a81e49), style = MaterialTheme.typography.titleMedium); Text("${item.reviewedByName.orEmpty()} · ${attendanceTime(item.reviewedAt, zone)}"); Text(item.reviewReason) } }
        if (item.canReview || (item.canReject ?: item.canReview)) item {
            OutlinedTextField(reason, controller::setCorrectionReviewReason, label = { Text(inlineText(R.string.inline_review_reason_required_939bed61)) }, modifier = Modifier.fillMaxWidth().testTag("attendance-review-reason"))
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Button(onClick = { confirm = "approved" }, enabled = item.canReview && item.blockedReasonCodes.isEmpty() && !state.loading && reason.isNotBlank(), modifier = Modifier.testTag("attendance-approve")) { Text(inlineText(R.string.inline_approve_8d032fbb)) }
                OutlinedButton(onClick = { confirm = "rejected" }, enabled = (item.canReject ?: item.canReview) && !state.loading && reason.isNotBlank(), modifier = Modifier.testTag("attendance-reject")) { Text(inlineText(R.string.inline_reject_8c35b60e)) }
            }
        }
        if (item.canCancel) item { OutlinedButton(onClick = { controller.decide(item, "cancel", "") }, enabled = !state.loading, modifier = Modifier.testTag("attendance-cancel-correction")) { Text(inlineText(R.string.inline_withdraw_pending_request_c5acbaa4)) } }
    }
}
