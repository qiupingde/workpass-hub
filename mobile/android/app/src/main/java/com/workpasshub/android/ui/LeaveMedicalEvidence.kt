package com.workpasshub.android.ui

import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.workpasshub.android.R
import com.workpasshub.android.WorkPassApplication
import com.workpasshub.android.data.LeaveMedicalMetadata
import com.workpasshub.android.data.LeaveAttachment
import com.workpasshub.android.data.LeaveRequest
import com.workpasshub.android.data.LeaveProofJournal
import com.workpasshub.android.i18n.inlineText
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.security.MessageDigest
import java.util.UUID
import java.time.LocalDate
import java.time.ZoneId

internal fun leaveUploadRetryKey(fingerprint: String, pending: Pair<String, String>?, newKey: () -> String): String? =
    if (pending == null) newKey() else if (pending.first == fingerprint) pending.second else null

/** Evidence stays in memory; no persistent URI permission or local medical cache. */
@Composable internal fun LeaveMedicalEvidence(row: LeaveRequest, companyId: String, owner: Boolean, model: WorkPassViewModel, timezone: String) {
    if (row.leaveType != "sick" || (!owner && !row.canReview && row.status == "pending")) return
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val identity = model.leaveAttachmentTicket()
    val boot = model.state.value.boot
    val server = model.state.value.serverUrl
    val journal = remember(context) { LeaveProofJournal((context.applicationContext as WorkPassApplication).sessionStore) }
    val journalScope = remember(server, boot?.user?.id, boot?.company?.id, companyId, row.id, owner) {
        if (owner && boot?.company?.id == companyId) runCatching { LeaveProofJournal.scope(server, boot.user.id, companyId, row.id) }.getOrNull() else null
    }
    val recovered = remember(journalScope, identity, owner) {
        if (!owner) Result.success(null) else runCatching { journal.read(requireNotNull(journalScope)) }
    }
    var expanded by remember(companyId, row.id, identity, row.version, row.status, row.canReview) { mutableStateOf(false) }
    var files by remember(companyId, row.id, identity, row.version, row.status, row.canReview) { mutableStateOf<List<LeaveAttachment>>(emptyList()) }
    var loading by remember(companyId, row.id, identity, row.version, row.status, row.canReview) { mutableStateOf(false) }
    var error by remember(companyId, row.id, identity, row.version, row.status, row.canReview) { mutableStateOf<String?>(null) }
    var revision by remember(companyId, row.id, identity, row.version, row.status, row.canReview) { mutableIntStateOf(0) }
    var uploadTicket by remember(companyId, row.id, identity, row.version, row.status, row.canReview) { mutableLongStateOf(-1) }
    var pendingUpload by remember(journalScope, identity, owner) { mutableStateOf(recovered.getOrNull()) }
    var restoredUpload by remember(journalScope, identity, owner) { mutableStateOf(recovered.getOrNull() != null) }
    var recoveryUnavailable by remember(journalScope, identity, owner) { mutableStateOf(recovered.isFailure) }
    var checkedAfterFailure by remember(companyId, row.id, identity) { mutableStateOf(false) }
    var certificateDate by remember(companyId, row.id, identity) { mutableStateOf("") }
    var certificateDays by remember(companyId, row.id, identity) { mutableStateOf("") }
    var clinic by remember(companyId, row.id, identity) { mutableStateOf("") }
    var metadataWarning by remember(companyId, row.id, identity) { mutableStateOf<String?>(null) }
    var uploadedInView by remember(companyId, row.id, identity, row.version, row.status, row.canReview) { mutableStateOf(false) }
    var pendingMedical by remember(companyId, row.id, identity) { mutableStateOf<LeaveMedicalMetadata?>(null) }
    val metadataInvalid = stringResource(R.string.leave_medical_invalid)
    val metadataNotSaved = stringResource(R.string.leave_medical_not_saved)
    val retryMismatch = stringResource(R.string.leave_upload_retry_mismatch)
    var selected by remember(companyId, row.id, identity, row.version, row.status, row.canReview) { mutableStateOf<Pair<LeaveAttachment, Long>?>(null) }
    LaunchedEffect(expanded, companyId, row.id, identity, row.version, row.status, row.canReview, revision) {
        if (expanded) {
            loading = true; error = null
            try { files = model.leaveAttachments(model.leaveAttachmentTicket(), companyId, row.id); if (pendingUpload != null) checkedAfterFailure = true }
            catch (e: CancellationException) { throw e }
            catch (_: Exception) { files = emptyList(); error = attendanceLabel("request_failed") }
            finally { loading = false }
        }
    }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        val ticket = uploadTicket; uploadTicket = -1
        val medical = pendingMedical; pendingMedical = null
        if (uri != null && ticket >= 0 && medical != null) scope.launch {
            loading = true; error = null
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
                val digest = MessageDigest.getInstance("SHA-256").digest(data.third).joinToString("") { "%02x".format(it) }
                val fingerprint = LeaveProofJournal.fingerprint(data.first, data.second, digest, medical)
                val uploadId = leaveUploadRetryKey(fingerprint, pendingUpload) { UUID.randomUUID().toString() }
                if (uploadId == null) { error = retryMismatch; return@launch }
                checkedAfterFailure = false
                val pending = fingerprint to uploadId
                try { journal.write(requireNotNull(journalScope), pending) } catch (e: Exception) { recoveryUnavailable = true; throw e }
                pendingUpload = pending; restoredUpload = false
                val result = model.uploadLeaveAttachment(ticket, companyId, row.id, uploadId, data.first, data.second, data.third, medical)
                try { journal.clear(requireNotNull(journalScope), pending) } catch (e: Exception) { recoveryUnavailable = true; throw e }
                pendingUpload = null
                uploadedInView = true
                revision++
                if (!medical.isEmpty && result.medical != medical) metadataWarning = metadataNotSaved
                else { certificateDate = ""; certificateDays = ""; clinic = "" }
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) { error = attendanceLabel(if (e is IllegalArgumentException) "attendance_attachment_invalid" else "request_failed") }
            finally { loading = false }
        }
    }
    val save = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/octet-stream")) { uri ->
        val chosen = selected; selected = null
        if (uri != null && chosen != null) scope.launch {
            loading = true; error = null
            try {
                val bytes = model.readLeaveAttachment(chosen.second, companyId, chosen.first.id)
                withContext(Dispatchers.IO) { context.contentResolver.openOutputStream(uri)?.use { it.write(bytes) } ?: throw IllegalArgumentException() }
            } catch (e: CancellationException) { throw e }
            catch (_: Exception) { error = attendanceLabel("request_failed") }
            finally { loading = false }
        }
    }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        row.medicalEvidence?.takeIf { it.requiredBeforeFinalApproval }?.let { rule ->
            Text(stringResource(R.string.leave_proof_required), style = MaterialTheme.typography.bodySmall)
            rule.dueOn?.let { Text(stringResource(R.string.leave_proof_due, it), style = MaterialTheme.typography.bodySmall) }
        }
        (if (uploadedInView && row.medicalEvidenceStatus != null) "received" else row.medicalEvidenceStatus)?.let { status ->
            val label = when (status) { "received" -> R.string.leave_proof_received; "overdue" -> R.string.leave_proof_overdue; "missing" -> R.string.leave_proof_missing; else -> null }
            label?.let { Text(stringResource(it), style = MaterialTheme.typography.bodySmall, modifier = Modifier.testTag("leave-proof-status-${row.id}")) }
        }
        TextButton(onClick = { expanded = !expanded }, modifier = Modifier.testTag("leave-evidence-${row.id}")) { Text(inlineText(R.string.inline_evidence_ae6c4a18)) }
        if (expanded) {
            val rule = row.medicalEvidence
            if (row.medicalEvidenceStatus == null && rule?.requiredBeforeFinalApproval == true && !loading && error == null && files.isEmpty()) {
                val overdue = rule.dueOn?.let { runCatching { LocalDate.now(ZoneId.of(timezone)).isAfter(LocalDate.parse(it)) }.getOrDefault(false) } ?: false
                Text(stringResource(if (overdue) R.string.leave_proof_overdue else R.string.leave_proof_missing), style = MaterialTheme.typography.bodySmall)
            }
            files.forEach { file -> Column {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text(file.filename, Modifier.weight(1f), style = MaterialTheme.typography.bodySmall)
                    TextButton(enabled = !loading, onClick = { selected = file to model.leaveAttachmentTicket(); save.launch(file.filename) }) { Text(inlineText(R.string.inline_save_ec8e6d58)) }
                }
                file.medical?.takeUnless { it.isEmpty }?.let { details ->
                    Text(stringResource(R.string.leave_medical_manual), style = MaterialTheme.typography.bodySmall)
                    details.certificateDate?.let { Text(stringResource(R.string.leave_medical_date_value, it), style = MaterialTheme.typography.bodySmall) }
                    details.certificateDays?.let { Text(stringResource(R.string.leave_medical_days_value, it), style = MaterialTheme.typography.bodySmall) }
                    details.clinic?.let { Text(stringResource(R.string.leave_medical_clinic_value, it), style = MaterialTheme.typography.bodySmall) }
                }
            } }
            if (pendingUpload != null) {
                Text(stringResource(R.string.leave_upload_uncertain), color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
                OutlinedButton(enabled = !loading, onClick = { checkedAfterFailure = false; revision++ }) { Text(stringResource(R.string.leave_upload_refresh)) }
                if (checkedAfterFailure) OutlinedButton(enabled = !loading && !recoveryUnavailable, onClick = {
                    val pending = pendingUpload
                    if (pending != null && runCatching { journal.clear(requireNotNull(journalScope), pending) }.isSuccess) {
                        pendingUpload = null; restoredUpload = false; checkedAfterFailure = false; error = null
                    } else recoveryUnavailable = true
                }) { Text(stringResource(R.string.leave_upload_clear)) }
            }
            if (recoveryUnavailable) Text(stringResource(R.string.leave_proof_recovery_unavailable), color = MaterialTheme.colorScheme.error)
            if (owner && row.status in listOf("pending", "approved") && (files.size < 8 || pendingUpload != null)) {
                Text(stringResource(R.string.leave_medical_manual), style = MaterialTheme.typography.bodySmall)
                OutlinedTextField(certificateDate, { certificateDate = it.take(10) }, enabled = !loading && !recoveryUnavailable && (pendingUpload == null || restoredUpload), label = { Text(stringResource(R.string.leave_medical_date)) }, singleLine = true, modifier = Modifier.fillMaxWidth().testTag("medical-date"))
                OutlinedTextField(certificateDays, { certificateDays = it.take(3) }, enabled = !loading && !recoveryUnavailable && (pendingUpload == null || restoredUpload), label = { Text(stringResource(R.string.leave_medical_days)) }, singleLine = true, keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(keyboardType = androidx.compose.ui.text.input.KeyboardType.Number), modifier = Modifier.fillMaxWidth().testTag("medical-days"))
                OutlinedTextField(clinic, { clinic = it.take(180) }, enabled = !loading && !recoveryUnavailable && (pendingUpload == null || restoredUpload), label = { Text(stringResource(R.string.leave_medical_clinic)) }, singleLine = true, modifier = Modifier.fillMaxWidth().testTag("medical-clinic"))
                OutlinedButton(enabled = !loading && !recoveryUnavailable, onClick = {
                    val details = runCatching { LeaveMedicalMetadata.fromInputs(certificateDate, certificateDays, clinic) }.getOrNull()
                    if (details == null) error = metadataInvalid else {
                        error = null; metadataWarning = null; pendingMedical = details; uploadTicket = model.leaveAttachmentTicket(); picker.launch(arrayOf("image/png", "image/jpeg", "application/pdf"))
                    }
                }) { Text(inlineText(R.string.inline_choose_and_upload_evidence_2011f1d0)) }
            }
            metadataWarning?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            if (loading) LinearProgressIndicator(Modifier.fillMaxWidth())
        }
    }
}
