package com.workpasshub.android.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.workpasshub.android.R
import com.workpasshub.android.data.ConflictRecord

@Composable internal fun ConflictLink(type: String, id: String, busy: Boolean, model: WorkPassViewModel) {
    TextButton(onClick = { model.conflictController.open(type, id) }, enabled = !busy, modifier = Modifier.testTag("conflicts-$type-$id")) { Text(stringResource(R.string.conflicts_view)) }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable internal fun ConflictsScreen(state: WorkPassState, model: WorkPassViewModel) {
    val screen = state.conflicts ?: return
    val controller = model.conflictController
    val back = { if (screen.detail != null) controller.refresh() else model.closeConflicts() }
    BackHandler(enabled = !state.busy, onBack = back)
    Scaffold(topBar = { TopAppBar(title = { Text(stringResource(if (screen.detail == null) R.string.conflicts_title else R.string.conflicts_record)) },
        navigationIcon = { IconButton(onClick = back, enabled = !state.busy, modifier = Modifier.testTag("conflicts-back")) { Icon(Icons.AutoMirrored.Filled.ArrowBack, stringResource(R.string.back)) } },
        actions = { if (screen.detail == null) IconButton(onClick = { controller.refresh() }, enabled = !state.busy, modifier = Modifier.testTag("conflicts-refresh")) { Icon(Icons.Default.Refresh, stringResource(R.string.refresh)) } }) }) { padding ->
        Column(Modifier.padding(padding).fillMaxSize()) {
            if (state.busy) LinearProgressIndicator(Modifier.fillMaxWidth())
            if (screen.detail != null) ConflictDetail(state, controller)
            else LazyColumn(Modifier.testTag("conflicts-list"), contentPadding = PaddingValues(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                screen.result?.let { result ->
                    item { Text(stringResource(R.string.conflicts_source, result.source.id), style = MaterialTheme.typography.labelMedium) }
                    item { ConflictSummary(result.source, state.busy, controller::openRecord, "source") }
                    item { HorizontalDivider() }
                    if (result.items.isEmpty()) item { Notice(stringResource(if (result.total == 0) R.string.conflicts_empty else R.string.conflicts_changed)) }
                    items(result.items, key = { "${it.recordType}-${it.id}" }) { row -> ConflictSummary(row, state.busy, controller::openRecord, "target") }
                    item { Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        TextButton(onClick = { controller.refresh(result.page - 1) }, enabled = !state.busy && result.page > 1) { Text(stringResource(R.string.conflicts_previous)) }
                        Text(stringResource(R.string.conflicts_page, result.page, maxOf(1, result.pages), result.total))
                        TextButton(onClick = { controller.refresh(result.page + 1) }, enabled = !state.busy && result.page < result.pages) { Text(stringResource(R.string.conflicts_next)) }
                    } }
                }
            }
        }
    }
}

@Composable private fun ConflictSummary(record: ConflictRecord, busy: Boolean, open: (ConflictRecord) -> Unit, kind: String) {
    Card(Modifier.fillMaxWidth().testTag("conflict-$kind-${record.id}")) { Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Text(stringResource(if (record.recordType == "leave") R.string.conflicts_leave else R.string.conflicts_time), fontWeight = FontWeight.SemiBold)
            StatusBadge(record.status)
        }
        Text(record.id, style = MaterialTheme.typography.labelSmall)
        Text(record.personName)
        Text(leaveDateRange(record.startOn, record.endOn))
        record.intervals.forEach { interval ->
            Text(if (interval.startMinute != null && interval.endMinute != null) "${interval.date} · ${minuteClock(interval.startMinute)}–${minuteClock(interval.endMinute)}" else "${interval.date} · ${stringResource(R.string.conflicts_unknown_time)}", style = MaterialTheme.typography.bodySmall)
        }
        if (record.mayOpen) TextButton(onClick = { open(record) }, enabled = !busy, modifier = Modifier.testTag("conflict-open-${record.id}")) { Text(stringResource(R.string.conflicts_open)) }
        else Text(stringResource(R.string.conflicts_summary_only), style = MaterialTheme.typography.bodySmall)
    } }
}

@Composable private fun ConflictDetail(state: WorkPassState, controller: ConflictController) {
    val screen = state.conflicts ?: return
    var action by remember(screen.detail?.id) { mutableStateOf<String?>(null) }
    LazyColumn(Modifier.testTag("conflict-detail-list"), contentPadding = PaddingValues(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        if (screen.unavailable) item { Notice(stringResource(R.string.conflicts_missing)) }
        screen.leave?.let { row ->
            item { Text(row.id, Modifier.testTag("conflict-detail-${row.id}"), style = MaterialTheme.typography.labelSmall) }
            item { Text(row.personName, style = MaterialTheme.typography.titleMedium); StatusBadge(row.status) }
            item { Text(row.displayPolicyName() ?: leaveTypeLabel(row.leaveType)); Text(leaveDateRange(row.startOn, row.endOn)); Text(row.reason) }
            item { LeaveRequestProgress(row, state.leaveConfiguration?.calendar?.timezone ?: "Asia/Singapore") }
            item { Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (row.canReview) {
                    Button(onClick = { action = "approved" }, enabled = !state.busy, modifier = Modifier.testTag("conflict-approve")) { Text(stringResource(R.string.approve)) }
                    OutlinedButton(onClick = { action = "rejected" }, enabled = !state.busy) { Text(stringResource(R.string.leave_reject)) }
                }
                if (row.canCancel) OutlinedButton(onClick = { action = "cancel" }, enabled = !state.busy) { Text(stringResource(R.string.leave_cancel)) }
            } }
        }
        screen.time?.let { row ->
            item { Text(row.id, Modifier.testTag("conflict-detail-${row.id}"), style = MaterialTheme.typography.labelSmall) }
            item { Text(row.personName, style = MaterialTheme.typography.titleMedium); StatusBadge(row.status) }
            item { Text("${row.date} · ${row.siteName}"); Text(if (row.startTime != null && row.endTime != null) "${row.startTime}–${row.endTime}" else stringResource(R.string.summary_only)) }
            item { Text(stringResource(R.string.time_summary, hours(row.normalMinutes), hours(row.otMinutes))); Text(row.remark) }
            if (!row.reviewReason.isNullOrBlank()) item { Text(row.reviewReason) }
            item { Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (row.canApprove) Button(onClick = { action = "approve" }, enabled = !state.busy) { Text(stringResource(R.string.approve)) }
                if (row.canReject) OutlinedButton(onClick = { action = "reject" }, enabled = !state.busy) { Text(stringResource(R.string.reject)) }
            } }
            if (row.canVoid) item { OutlinedButton(onClick = { action = "void" }, enabled = !state.busy, modifier = Modifier.testTag("conflict-void")) { Text(stringResource(R.string.conflicts_void)) } }
        }
    }
    action?.let { command ->
        var reason by remember(command) { mutableStateOf("") }
        val requiresReason = command in listOf("void", "reject", "approved", "rejected")
        AlertDialog(onDismissRequest = { action = null }, title = { Text(stringResource(when (command) {
            "void" -> R.string.conflicts_void_confirm; "cancel" -> R.string.leave_cancel_confirm
            "approved" -> R.string.leave_approve_stage_confirm; "rejected" -> R.string.leave_reject_confirm
            "reject" -> R.string.rejection_reason; else -> R.string.confirm_approve
        })) }, text = { Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            if (command == "void") Text(stringResource(R.string.conflicts_void_note))
            if (requiresReason) OutlinedTextField(reason, { reason = it.take(1000) }, label = { Text(stringResource(if (command == "void") R.string.conflicts_void_reason else R.string.leave_review_reason)) }, modifier = Modifier.testTag("conflict-action-reason"))
        } }, confirmButton = { TextButton(onClick = { action = null; controller.decide(command, reason) }, enabled = !requiresReason || reason.isNotBlank(), modifier = Modifier.testTag("conflict-confirm")) { Text(stringResource(R.string.confirm)) } }, dismissButton = { TextButton(onClick = { action = null }) { Text(stringResource(R.string.cancel)) } })
    }
}
