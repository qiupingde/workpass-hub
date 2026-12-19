package com.workpasshub.android.ui

import com.workpasshub.android.i18n.inlineText

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.workpasshub.android.BuildConfig
import com.workpasshub.android.data.ReassignedLeaveItem
import com.workpasshub.android.i18n.AppLanguageRuntime
import com.workpasshub.android.i18n.configuredText
import com.workpasshub.android.R
import com.workpasshub.android.data.LeaveRequest

@Composable internal fun LeaveScreen(state: WorkPassState, model: WorkPassViewModel) {
    val linked = state.boot?.membership?.personId != null
    val reviewer = state.leaveConfiguration?.canReview == true || state.leavePage.canReview
    var action by remember(state.boot?.company?.id, state.boot?.user?.id, state.boot?.membership, state.boot?.permissions, state.leaveScope) { mutableStateOf<Pair<LeaveRequest, String>?>(null) }
    var reassignedAction by remember(state.boot?.company?.id, state.boot?.user?.id, state.boot?.membership, state.boot?.permissions) { mutableStateOf<Pair<ReassignedLeaveItem, String>?>(null) }
    val candidate by model.reassignedLeaveController.state.collectAsStateWithLifecycle()
    LaunchedEffect(state.boot?.company?.id, state.boot?.user?.id, state.boot?.membership, state.boot?.permissions, state.leaveScope, state.leaveRequestId) {
        if (BuildConfig.DEBUG) model.reassignedLeaveController.open(state.leaveRequestId.takeIf { state.leaveScope == "review" })
    }
    DisposableEffect(model) { onDispose { model.reassignedLeaveController.clear() } }
    BackHandler(enabled = state.leaveTab != LeaveTab.REQUESTS && !state.busy) { model.selectLeaveTab(LeaveTab.REQUESTS) }
    Column(Modifier.fillMaxSize()) {
        if (state.leaveWithdrawalPending) {
            Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(stringResource(R.string.leave_withdrawal_pending), style = MaterialTheme.typography.bodySmall)
                TextButton(onClick = model::recoverLeaveWithdrawal, enabled = !state.busy && !state.loading, modifier = Modifier.testTag("leave-withdrawal-recover-inline")) { Text(stringResource(R.string.retry)) }
            }
        }
        if (linked) TextButton(onClick = model::openHolidays, enabled = !state.busy && !state.loading, modifier = Modifier.padding(horizontal = 20.dp).testTag("leave-holidays")) { Text(inlineText(R.string.inline_my_public_holiday_dates_28286e8a)) }
        TextButton(onClick = model::openEntitlements, enabled = !state.busy && !state.loading, modifier = Modifier.padding(horizontal = 20.dp).testTag("leave-entitlements")) { Text(inlineText(R.string.inline_entitlements_ledger_and_revocations_f0fae1c1)) }
        Row(Modifier.padding(horizontal = 20.dp).horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            LeaveTab.entries.filter { it != LeaveTab.BALANCES || linked }.forEach { tab -> FilterChip(state.leaveTab == tab, { model.selectLeaveTab(tab) }, enabled = !state.busy && !state.loading && candidate?.busy != true,
                label = { Text(stringResource(when (tab) { LeaveTab.REQUESTS -> R.string.leave_tab_requests; LeaveTab.BALANCES -> R.string.leave_tab_balances; LeaveTab.CALENDAR -> R.string.leave_tab_calendar })) },
                modifier = Modifier.testTag("leave-tab-${tab.name.lowercase()}")) }
        }
        when (state.leaveTab) {
            LeaveTab.BALANCES -> LeaveBalanceScreen(state, model)
            LeaveTab.CALENDAR -> LeaveCalendarScreen(state, model)
            LeaveTab.REQUESTS -> LeaveRequestList(state, model, linked, reviewer, candidate, { reassignedAction = it }) { action = it }
        }
    }
    reassignedAction?.let { (row, decision) ->
        var reason by remember(row.id, row.version, decision) { mutableStateOf("") }
        AlertDialog(onDismissRequest = { reassignedAction = null }, title = { Text(stringResource(if (decision == "approved") R.string.leave_approve_stage_confirm else R.string.leave_reject_confirm)) }, text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(leaveDateRange(row.startOn, row.endOn))
                Text(stringResource(R.string.leave_stage, row.currentStep, row.stepCount))
                OutlinedTextField(reason, { reason = it.take(1000) }, label = { Text(stringResource(R.string.leave_review_reason)) }, minLines = 2)
            }
        }, confirmButton = { TextButton(onClick = { if (model.reassignedLeaveController.decide(row.id, row.version, decision, reason) != null) reassignedAction = null }, enabled = reason.isNotBlank() && candidate?.busy == false && !state.busy && !state.loading) { Text(stringResource(R.string.confirm)) } }, dismissButton = { TextButton(onClick = { reassignedAction = null }) { Text(stringResource(R.string.cancel)) } })
    }
    action?.let { (row, decision) ->
        val enabled = canConfirmLeaveAction(row, decision, state.leavePage.items, state.busy, state.loading)
        LeaveActionDialog(row, decision, enabled, onDismiss = { action = null }, onConfirm = { reason -> action = null; model.actOnLeave(row, decision, reason) })
    }
}

internal fun canConfirmLeaveAction(row: LeaveRequest, decision: String, items: List<LeaveRequest>, busy: Boolean, loading: Boolean): Boolean =
    !busy && !loading && items.any { it.id == row.id && it.version == row.version && !it.snapshotIssue && if (decision == "cancel") it.canCancel else it.canReview }

@Composable internal fun LeaveActionDialog(row: LeaveRequest, decision: String, enabled: Boolean, onDismiss: () -> Unit, onConfirm: (String) -> Unit) {
    var reason by remember(row.id, row.version, decision) { mutableStateOf("") }
    AlertDialog(onDismissRequest = onDismiss, title = { Text(stringResource(when (decision) { "cancel" -> R.string.leave_cancel_confirm; "approved" -> if (row.managed) R.string.leave_approve_stage_confirm else R.string.leave_approve_confirm; else -> R.string.leave_reject_confirm })) }, text = {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(leaveDateRange(row.startOn, row.endOn))
            if (row.managed && row.currentStep != null && row.stepCount != null) Text(stringResource(R.string.leave_stage, row.currentStep, row.stepCount))
            if (decision == "cancel") Text(stringResource(R.string.leave_withdraw_impact))
            else OutlinedTextField(reason, { reason = it.take(1000) }, label = { Text(stringResource(R.string.leave_review_reason)) }, minLines = 2)
        }
    }, confirmButton = { TextButton(onClick = { onConfirm(reason) }, enabled = enabled && (decision == "cancel" || reason.isNotBlank()), modifier = Modifier.testTag("leave-action-confirm")) { Text(stringResource(R.string.confirm)) } }, dismissButton = { TextButton(onClick = onDismiss, modifier = Modifier.testTag("leave-action-dismiss")) { Text(stringResource(R.string.cancel)) } })
}

@Composable private fun LeaveRequestList(state: WorkPassState, model: WorkPassViewModel, linked: Boolean, reviewer: Boolean, candidate: ReassignedLeaveController.State?, onReassignedAction: (Pair<ReassignedLeaveItem, String>) -> Unit, onAction: (Pair<LeaveRequest, String>) -> Unit) {
    LazyColumn(modifier = Modifier.testTag("leave-request-list"), contentPadding = PaddingValues(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item { WorkspaceFeatureHeader(stringResource(R.string.leave_title), WorkspaceIcons.Leave, artwork = R.drawable.hr_leave_v16) }
        if (candidate != null && showReassignedSection(candidate)) {
            item { Text(stringResource(R.string.leave_reassigned_title), style = MaterialTheme.typography.titleMedium) }
            if (candidate.loading || candidate.busy) item { LinearProgressIndicator(Modifier.fillMaxWidth()) }
            if (candidate.problem != null) item { ReassignedFailureNotice(candidate, { model.reassignedLeaveController.refresh() }) }
            items(candidate.page?.items.orEmpty(), key = { "reassigned-${it.id}" }) { row ->
                ReassignedLeaveCard(row, !candidate.loading && !candidate.busy && !state.loading && !state.busy, onReassignedAction)
            }
            if (candidate.previous.isNotEmpty() || candidate.page?.nextCursor != null) item { Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (candidate.previous.isNotEmpty()) TextButton(onClick = { model.reassignedLeaveController.previous() }, enabled = !candidate.loading && !candidate.busy) { Text(stringResource(R.string.back)) }
                if (candidate.page?.nextCursor != null) TextButton(onClick = { model.reassignedLeaveController.next() }, enabled = !candidate.loading && !candidate.busy) { Text(stringResource(R.string.load_more)) }
            } }
        }
        if (linked && reviewer) item { Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            FilterChip(state.leaveScope == "mine", { model.openLeaves("mine") }, enabled = !state.busy && !state.loading && candidate?.busy != true, label = { Text(stringResource(R.string.leave_mine)) })
            FilterChip(state.leaveScope == "review", { model.openLeaves("review") }, enabled = !state.busy && !state.loading && candidate?.busy != true, label = { Text(stringResource(R.string.leave_review)) })
        } }
        if (linked && state.leaveScope == "mine") {
            if (state.leaveConfiguration?.managed == true && state.leaveConfiguration.selectablePolicies(state.leaveCapabilities).isEmpty()) item { Notice(stringResource(R.string.leave_no_policies)) }
            item { Button(onClick = model::newLeave, enabled = !state.busy && (state.leaveConfiguration?.managed != true || state.leaveConfiguration.selectablePolicies(state.leaveCapabilities).isNotEmpty()), modifier = Modifier.fillMaxWidth()) { Text(stringResource(R.string.leave_new)) } }
        }
        item { Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf("", "pending", "approved", "rejected", "cancelled").forEach { status -> FilterChip(state.leaveStatus == status, { model.setLeaveStatus(status) }, enabled = !state.busy && !state.loading, label = { Text(statusLabel(status)) }) }
        } }
        if (state.leaveRequestId != null) item { OutlinedButton(onClick = model::showAllLeaveRequests, enabled = !state.loading && !state.busy && candidate?.busy != true, modifier = Modifier.testTag("leave-show-all")) { Text(stringResource(R.string.leave_show_all_requests)) } }
        if (state.leavePage.items.isEmpty() && !state.loading) item { WorkspaceEmptyCard(stringResource(R.string.leave_empty), stringResource(R.string.empty_filter_hint), artwork = null, icon = WorkspaceIcons.Leave) }
        items(state.leavePage.items, key = { it.id }) { row -> Card { Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            if (state.leaveScope == "review") Text(row.personName, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) { Text(row.displayPolicyName() ?: leaveTypeLabel(row.leaveType), style = MaterialTheme.typography.titleSmall, modifier = Modifier.weight(1f)); StatusBadge(row.status) }
            Text(leaveDateRange(row.startOn, row.endOn))
            Text(row.reason, style = MaterialTheme.typography.bodyMedium)
            if (row.reviewReason.isNotBlank()) Text(stringResource(R.string.review_note, row.reviewReason), color = MaterialTheme.colorScheme.onSurfaceVariant)
            LeaveRequestProgress(row, state.leaveConfiguration?.calendar?.timezone ?: "Asia/Singapore", if (row.personId == state.boot?.membership?.personId) ({ source -> model.holidayController.openSource(source, row.personId) }) else null, model, state.boot?.company?.id, row.personId == state.boot?.membership?.personId, state.boot?.user?.id, listOf(state.boot?.membership, state.boot?.permissions))
            if (row.calculationMode == "roster") row.segments?.let { RosterLeaveDetails(it) }
            if (!row.snapshotIssue && (row.canRequestRevocation || row.revocation?.canOpen == true)) OutlinedButton(onClick = { model.entitlementController.leave(row.id, state.leaveScope) }, enabled = !state.busy, modifier = Modifier.testTag("leave-revocation-${row.id}")) { Text(inlineText(R.string.inline_approved_leave_revocation_daa451d9)) }
            ConflictLink("leave", row.id, state.busy, model)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (!row.snapshotIssue && row.canCancel) OutlinedButton(onClick = { onAction(row to "cancel") }, enabled = !state.busy, modifier = Modifier.testTag("leave-cancel-${row.id}")) { Text(stringResource(R.string.leave_cancel)) }
                if (!row.snapshotIssue && row.canReview && (row.calculationMode != "roster" || state.leaveCapabilities?.rosterReview == true)) {
                    Button(onClick = { onAction(row to "approved") }, enabled = !state.busy, modifier = Modifier.testTag("leave-approve-${row.id}")) { Text(stringResource(R.string.approve)) }
                    OutlinedButton(onClick = { onAction(row to "rejected") }, enabled = !state.busy, modifier = Modifier.testTag("leave-reject-${row.id}")) { Text(stringResource(R.string.leave_reject)) }
                }
            }
        } } }
        item { PageFooter(state.leavePage.items.size, state.leavePage.total, state.loading, model::loadMore) }
    }
}

@Composable internal fun ReassignedFailureNotice(state: ReassignedLeaveController.State, retry: () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(stringResource(if (state.problem == ReassignedLeaveController.Problem.RESULT_UNKNOWN) R.string.leave_reassigned_uncertain else R.string.request_failed))
        TextButton(onClick = retry, enabled = !state.loading && !state.busy, modifier = Modifier.testTag("reassigned-retry")) { Text(stringResource(R.string.refresh)) }
    }
}

@Composable internal fun ReassignedLeaveCard(row: ReassignedLeaveItem, enabled: Boolean, onAction: (Pair<ReassignedLeaveItem, String>) -> Unit) {
    Card { Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(row.personName, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
        Text(configuredText(row.policyName, row.policyNameTranslations, AppLanguageRuntime.currentTag()), style = MaterialTheme.typography.titleSmall)
        Text(leaveDateRange(row.startOn, row.endOn)); Text(row.reason)
        Text(stringResource(R.string.leave_stage, row.currentStep, row.stepCount))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(onClick = { onAction(row to "approved") }, enabled = enabled, modifier = Modifier.testTag("reassigned-approve-${row.id}")) { Text(stringResource(R.string.approve)) }
            OutlinedButton(onClick = { onAction(row to "rejected") }, enabled = enabled, modifier = Modifier.testTag("reassigned-reject-${row.id}")) { Text(stringResource(R.string.leave_reject)) }
        }
    } }
}
