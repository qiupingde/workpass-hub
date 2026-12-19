package com.workpasshub.android.ui.profile

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.workpasshub.android.R
import com.workpasshub.android.ui.WorkPassViewModel
import com.workpasshub.android.ui.StatusBadge
import java.time.Instant
import java.time.ZoneId
import com.workpasshub.android.ui.payroll.PayrollDateDisplay

@Composable fun FamilyScreen(model: WorkPassViewModel) = FamilyScreenContent(model.familyController)

@OptIn(ExperimentalMaterial3Api::class)
@Composable internal fun FamilyScreenContent(controller: FamilyController) {
    val state by controller.state.collectAsStateWithLifecycle()
    val current = state ?: return
    var confirmRemove by remember { mutableStateOf(false) }
    BackHandler { controller.clear() }
    Scaffold(topBar = { TopAppBar(title = { Text(stringResource(R.string.family_title)) }, navigationIcon = {
        TextButton(onClick = controller::clear) { Text(stringResource(R.string.back)) }
    }, actions = { TextButton(onClick = { controller.refresh() }, enabled = !current.loading && !current.historyLoading && !current.actionLoading) { Text(stringResource(R.string.refresh)) } }) }) { padding ->
        LazyColumn(Modifier.padding(padding).fillMaxSize().testTag("family-list"), contentPadding = PaddingValues(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            item { Text(stringResource(R.string.family_intro), style = MaterialTheme.typography.bodyMedium) }
            if (current.pending != null || current.recoveryBlocked || current.actionNotice == "confirmed") item {
                Card(Modifier.fillMaxWidth().testTag("family-write-status")) { Column(Modifier.padding(16.dp)) {
                    Text(stringResource(when (current.actionNotice) {
                        "storage" -> R.string.family_write_storage
                        "unresolved" -> R.string.family_write_unresolved
                        "confirmed" -> R.string.family_write_confirmed
                        else -> R.string.family_write_pending
                    }))
                    if (current.actionLoading) LinearProgressIndicator(Modifier.fillMaxWidth())
                    if (current.pending != null) {
                        TextButton(onClick = controller::recover, enabled = !current.actionLoading && !current.loading, modifier = Modifier.testTag("family-write-check")) { Text(stringResource(R.string.family_write_check)) }
                        if (current.canRetry) TextButton(onClick = controller::transmit, enabled = !current.actionLoading && !current.loading, modifier = Modifier.testTag("family-write-retry")) { Text(stringResource(R.string.family_write_retry)) }
                        TextButton(onClick = { confirmRemove = true }, enabled = !current.actionLoading && !current.loading, modifier = Modifier.testTag("family-write-remove")) { Text(stringResource(R.string.family_write_remove)) }
                    }
                } }
            }
            if (current.loading) item { LinearProgressIndicator(Modifier.fillMaxWidth()) }
            if (current.error) item { Text(stringResource(R.string.family_error)); TextButton(onClick = { controller.refresh() }) { Text(stringResource(R.string.retry)) } }
            if (current.loaded && !current.enabled) item { Text(stringResource(R.string.family_disabled)) }
            if (current.loaded && current.enabled && current.items.isEmpty()) item { Text(stringResource(R.string.family_empty)) }
            items(current.items, key = { it.id }) { row ->
                Card(Modifier.fillMaxWidth()) { Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(row.name, style = MaterialTheme.typography.titleMedium)
                    Text(stringResource(when (row.relation) { "spouse" -> R.string.family_spouse; "child" -> R.string.family_child; "parent" -> R.string.family_parent; else -> R.string.family_other }))
                    row.birthDate?.let { date -> PayrollDateDisplay.date(date)?.let { Text(stringResource(R.string.family_birth_date, it)) } }
                    if (current.writeAvailable) TextButton(onClick = { controller.startEdit(row) }, enabled = current.pending == null && !current.recoveryBlocked && !current.loading && !current.historyLoading && !current.actionLoading, modifier = Modifier.testTag("family-write-edit-" + row.id)) { Text(stringResource(R.string.family_write_apply)) }
                } }
            }
            if (current.cursor != null) item { TextButton(onClick = { controller.refresh(more = true) }, enabled = !current.loading && !current.historyLoading && !current.actionLoading) { Text(stringResource(R.string.load_more)) } }
            if (current.loaded && current.enabled && current.correctionsAvailable) {
                item { Text(stringResource(R.string.family_correction_history), style = MaterialTheme.typography.titleLarge) }
                item { Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    TextButton(onClick = { controller.loadHistory("pending") }, enabled = !current.loading && !current.historyLoading, modifier = Modifier.testTag("family-history-pending")) { Text(stringResource(R.string.family_correction_pending)) }
                    TextButton(onClick = { controller.loadHistory("closed") }, enabled = !current.loading && !current.historyLoading, modifier = Modifier.testTag("family-history-closed")) { Text(stringResource(R.string.family_correction_closed)) }
                } }
                if (current.historyLoading) item { LinearProgressIndicator(Modifier.fillMaxWidth()) }
                if (current.historyError) item { Text(stringResource(R.string.family_correction_error), modifier = Modifier.testTag("family-history-error")) }
                if (current.historyStatus != null && !current.historyLoading && !current.historyError && current.history.isEmpty()) item { Text(stringResource(R.string.family_correction_empty)) }
                items(current.history, key = { "family-correction-" + it.id }) { row ->
                    Card(Modifier.fillMaxWidth().testTag("family-correction-" + row.id)) { Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        StatusBadge(row.status)
                        val day = runCatching { Instant.ofEpochMilli(row.createdAt).atZone(ZoneId.systemDefault()).toLocalDate().toString() }.getOrNull()
                        val display = day?.let { PayrollDateDisplay.date(it) }
                        if (display != null) Text(display, style = MaterialTheme.typography.bodyMedium)
                        Text(stringResource(R.string.family_correction_reference, row.id.take(8)), style = MaterialTheme.typography.labelSmall)
                        TextButton(onClick = { controller.loadHistoryDetail(row) }, enabled = !current.historyLoading, modifier = Modifier.testTag("family-correction-view-" + row.id)) { Text(stringResource(R.string.family_correction_view)) }
                    } }
                }
                if (current.historyCursor != null) item { TextButton(onClick = { current.historyStatus?.let { controller.loadHistory(it, more = true) } }, enabled = !current.historyLoading) { Text(stringResource(R.string.load_more)) } }
            }
        }
    }
    current.historyDetail?.let { detail ->
        AlertDialog(onDismissRequest = controller::closeHistoryDetail, modifier = Modifier.testTag("family-correction-detail"), title = { Text(stringResource(R.string.family_correction_history)) }, text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                StatusBadge(detail.status)
                if (detail.stale == true) Text(stringResource(R.string.family_correction_stale), color = MaterialTheme.colorScheme.error, modifier = Modifier.testTag("family-correction-stale"))
                Text(stringResource(R.string.contact_original), style = MaterialTheme.typography.titleSmall)
                FamilyCorrectionFields(detail.before)
                Text(stringResource(R.string.contact_proposed), style = MaterialTheme.typography.titleSmall)
                FamilyCorrectionFields(detail.proposed)
                Text(stringResource(R.string.contact_reason), style = MaterialTheme.typography.titleSmall)
                Text(detail.reason)
                detail.review?.let { Text(stringResource(R.string.contact_review_note), style = MaterialTheme.typography.titleSmall); Text(it.reason) }
            }
        }, confirmButton = { TextButton(onClick = controller::closeHistoryDetail) { Text(stringResource(R.string.close)) } },
            dismissButton = { if (detail.status == "pending" && current.writeAvailable && current.pending == null && !current.recoveryBlocked) TextButton(onClick = controller::startCancel, modifier = Modifier.testTag("family-write-cancel")) { Text(stringResource(R.string.contact_cancel_request)) } })
    }
    controller.editDraft?.let { FamilyEditDialog(controller, it, current.actionNotice) }
    controller.cancelDraft?.let { FamilyCancelDialog(controller, it, current.actionNotice) }
    if (confirmRemove) AlertDialog(onDismissRequest = { confirmRemove = false }, title = { Text(stringResource(R.string.family_write_remove)) }, text = { Text(stringResource(R.string.family_write_remove_warning)) }, confirmButton = { TextButton(onClick = { controller.dismissRecovery(); confirmRemove = false }) { Text(stringResource(R.string.family_write_remove)) } }, dismissButton = { TextButton(onClick = { confirmRemove = false }) { Text(stringResource(R.string.cancel)) } })
}

@Composable private fun FamilyCorrectionFields(fields: com.workpasshub.android.data.profile.FamilyCorrectionFields) {
    Text(fields.name)
    Text(stringResource(when (fields.relation) { "spouse" -> R.string.family_spouse; "child" -> R.string.family_child; "parent" -> R.string.family_parent; else -> R.string.family_other }))
    fields.birthDate?.let { date -> PayrollDateDisplay.date(date)?.let { Text(stringResource(R.string.family_birth_date, it)) } }
}
