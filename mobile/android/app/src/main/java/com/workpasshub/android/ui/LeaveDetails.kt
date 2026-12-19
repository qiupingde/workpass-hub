package com.workpasshub.android.ui

import com.workpasshub.android.i18n.inlineText
import com.workpasshub.android.i18n.configuredText

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.workpasshub.android.BuildConfig
import com.workpasshub.android.R
import com.workpasshub.android.data.ApiException
import com.workpasshub.android.data.LeaveApprovalStage
import com.workpasshub.android.data.LeavePreview
import com.workpasshub.android.data.LeaveRequest
import com.workpasshub.android.data.LeaveWorkflowMatch
import com.workpasshub.android.data.LeaveFormatCapabilities
import com.workpasshub.android.data.rosterDisplaySegments
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

@Composable internal fun leaveTypeLabel(value: String): String = stringResource(when (value) {
    "annual" -> R.string.leave_annual; "sick" -> R.string.leave_sick; "unpaid" -> R.string.leave_unpaid; else -> R.string.leave_other
})
@Composable internal fun leaveUnitLabel(value: String): String = stringResource(when (value) {
    "half_day" -> R.string.leave_unit_half_day; "hours" -> R.string.leave_unit_hours; else -> R.string.leave_unit_day
})

/** Route and names are server-selected facts; this summary never offers a client route override. */
@Composable internal fun LeaveWorkflowRouteSummary(match: LeaveWorkflowMatch?, legacyRouteName: String?, workflowName: String? = null, workflowNameTranslations: Map<String, String> = emptyMap()) {
    val name = match?.routeName?.takeIf { it.isNotBlank() } ?: legacyRouteName?.takeIf { it.isNotBlank() } ?: return
    Column(Modifier.fillMaxWidth().testTag("leave-workflow-summary"), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(inlineText(R.string.inline_approval_path_36aa2221), style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        workflowName?.let { Text(configuredText(it, workflowNameTranslations), style = MaterialTheme.typography.bodyMedium) }
        Text(configuredText(name, match?.routeNameTranslations ?: emptyMap()), Modifier.testTag("leave-workflow-route"), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
        match?.let {
            Text(stringResource(if (it.fallback) R.string.leave_workflow_fallback else R.string.leave_workflow_selected),
                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable internal fun LeaveStages(stages: List<LeaveApprovalStage>, timezone: String, showDecisions: Boolean = true) {
    stages.forEachIndexed { position, stage ->
        Column(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Surface(color = MaterialTheme.colorScheme.primaryContainer, shape = MaterialTheme.shapes.small) {
                    Text("${position + 1}", Modifier.padding(horizontal = 10.dp, vertical = 4.dp), color = MaterialTheme.colorScheme.onPrimaryContainer, style = MaterialTheme.typography.labelLarge)
                }
                Text(configuredText(stage.name, stage.nameTranslations), Modifier.weight(1f).padding(top = 3.dp), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
            }
            Text(stringResource(if (stage.mode == "all") R.string.leave_step_all else R.string.leave_step_any), style = MaterialTheme.typography.bodySmall)
            if (showDecisions) Text(stringResource(when (stage.status) {
                "current" -> R.string.leave_stage_current; "completed" -> R.string.leave_stage_completed; "stopped" -> R.string.leave_stage_stopped; else -> R.string.leave_stage_waiting
            }), style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.primary)
            stage.approvers.forEach { approver ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text(approver.name, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
                    if (showDecisions) Text(
                        if (approver.decision == "pending" && stage.status in setOf("completed", "stopped"))
                            stringResource(R.string.leave_no_further_action)
                        else statusLabel(approver.decision),
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
                if (showDecisions) {
                    approver.reason?.takeIf { it.isNotBlank() }?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
                    approver.decidedAt?.takeIf { it > 0 }?.let { timestamp ->
                        val zone = runCatching { ZoneId.of(timezone) }.getOrDefault(ZoneId.of("Asia/Singapore"))
                        Text(DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm").withZone(zone).format(Instant.ofEpochMilli(timestamp)), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
            if (position < stages.lastIndex) HorizontalDivider(Modifier.padding(top = 8.dp))
        }
    }
}

@Composable internal fun LeaveRequestProgress(row: LeaveRequest, timezone: String, onHoliday: ((com.workpasshub.android.data.holiday.HolidaySource) -> Unit)? = null, model: WorkPassViewModel? = null, companyId: String? = null, isOwner: Boolean = false, userId: String? = null, identityStamp: Any? = null) {
    var expanded by remember(row.id) { mutableStateOf(false) }
    var helpExpanded by remember(row.id, row.version, companyId, userId, identityStamp) { mutableStateOf(false) }
    if (row.snapshotIssue) {
        Text(stringResource(R.string.leave_snapshot_issue), color = MaterialTheme.colorScheme.error, modifier = Modifier.testTag("leave-snapshot-issue-${row.id}"))
        return
    }
    if (model != null && companyId != null) LeaveMedicalEvidence(row, companyId, isOwner, model, timezone)
    row.funding?.let { funding -> DetailSection(inlineText(R.string.inline_leave_credit_details_18373d90)) { com.workpasshub.android.ui.entitlement.FundingCard(funding, saved = true) } }
    if (row.managed) {
        LeaveWorkflowRouteSummary(row.workflowMatch, row.routeName, row.workflowName, row.workflowNameTranslations)
        row.durationMinutes?.let { KeyValue(leaveUnitLabel(row.unit ?: "day"), stringResource(R.string.leave_duration_minutes, it)) }
        row.dayExplanations?.let { days -> DetailSection(inlineText(R.string.inline_daily_calculation_e82649b7)) { com.workpasshub.android.ui.holiday.LeaveDayExplanations(days, saved = true, onOpen = onHoliday) } }
        if (row.currentStep != null && row.stepCount != null && row.status == "pending")
            Text(stringResource(R.string.leave_stage, row.currentStep, row.stepCount), Modifier.testTag("leave-workflow-progress-${row.id}"), fontWeight = FontWeight.Medium)
        if (isOwner && row.status == "pending") {
            TextButton(onClick = { helpExpanded = !helpExpanded }, modifier = Modifier.testTag("leave-approval-help-${row.id}")) { Text(stringResource(R.string.leave_approval_help)) }
            if (helpExpanded) {
                Text(stringResource(R.string.leave_reviewer_changes), modifier = Modifier.testTag("leave-approval-help-text-${row.id}"), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                if (model != null && companyId != null && userId != null) {
                    key(companyId, userId, identityStamp, row.id, row.version) {
                        LeaveApprovalStatusCheck(row.id, onRefresh = model::refresh) { model.checkOwnLeaveApproval(companyId, userId, row.id, row.version) }
                    }
                }
            }
        }
        TextButton(onClick = { expanded = !expanded }, modifier = Modifier.testTag("leave-workflow-history-${row.id}")) { Text(stringResource(R.string.leave_history)) }
        if (expanded) {
            if (row.stages.isEmpty()) Text(stringResource(R.string.leave_history_empty))
            LeaveStages(row.stages, timezone)
            if (BuildConfig.DEBUG && isOwner && model != null && companyId != null) {
                val capability by model.reassignedLeaveController.state.collectAsStateWithLifecycle()
                if (capability?.available == true) ReassignmentOwnerHistory(row, timezone, companyId, model)
            }
        }
    } else Text(stringResource(R.string.leave_legacy_history), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable internal fun LeaveApprovalStatusCheck(requestId: String, onRefresh: () -> Unit, check: suspend () -> String) {
    var checking by remember { mutableStateOf(false) }
    var availability by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    OutlinedButton(onClick = { checking = true; availability = null; scope.launch {
        try { availability = check() }
        catch (e: CancellationException) { throw e }
        catch (e: ApiException) { availability = if (e.status == 409) "changed" else "unknown" }
        catch (_: Exception) { availability = "unknown" }
        finally { checking = false }
    } }, enabled = !checking, modifier = Modifier.testTag("leave-approval-check-$requestId")) { Text(stringResource(R.string.leave_approval_check)) }
    availability?.let { Text(stringResource(when (it) { "needs_attention" -> R.string.leave_approval_needs_attention; "not_detected" -> R.string.leave_approval_not_detected; "changed" -> R.string.leave_approval_changed; else -> R.string.leave_approval_unknown }), modifier = Modifier.testTag("leave-approval-result-$requestId"), style = MaterialTheme.typography.bodySmall) }
    if (availability == "changed") {
        TextButton(onClick = { availability = null; onRefresh() }, modifier = Modifier.testTag("leave-approval-refresh-$requestId")) { Text(stringResource(R.string.refresh)) }
    }
}

@Composable internal fun LeavePreviewCard(preview: LeavePreview, timezone: String, capability: LeaveFormatCapabilities? = null, policyMode: String? = null, policyId: String? = null, onHoliday: ((com.workpasshub.android.data.holiday.HolidaySource) -> Unit)? = null) {
    Card { Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(stringResource(R.string.leave_preview_title), style = MaterialTheme.typography.titleMedium)
        preview.medicalEvidence?.takeIf { it.requiredBeforeFinalApproval }?.let { rule ->
            Text(stringResource(R.string.leave_proof_required), style = MaterialTheme.typography.bodySmall)
            rule.dueOn?.let { Text(stringResource(R.string.leave_proof_due, it), style = MaterialTheme.typography.bodySmall) }
        }
        if (preview.employmentEndConflict) Text(stringResource(R.string.leave_employment_end_warning), modifier = Modifier.testTag("leave-employment-warning"))
        if (preview.payrollProtected) Text(stringResource(R.string.leave_payroll_protected), color = MaterialTheme.colorScheme.error)
        preview.policyName?.let { Text(configuredText(it, preview.policyNameTranslations), fontWeight = FontWeight.Medium) }
        SummaryAmount(if (preview.funding != null) inlineText(R.string.inline_leave_coverage_68b21dae) else stringResource(R.string.leave_charged_duration), stringResource(R.string.leave_duration_minutes, preview.durationMinutes))
        if (preview.policyId != null && preview.calculationMode != "roster") Text(stringResource(R.string.leave_fixed_policy_time_notice), style = MaterialTheme.typography.bodySmall, modifier = Modifier.testTag("leave-fixed-policy-time-notice"))
        if (preview.funding == null) {
            if (preview.calculationMode != "roster") preview.dailyMinutes?.let { Text(stringResource(R.string.leave_day_conversion, it), style = MaterialTheme.typography.bodySmall) }
            if (preview.quotaMode == "unlimited") KeyValue(stringResource(R.string.leave_balance_available), stringResource(R.string.leave_unlimited_quota))
            else if (preview.yearBreakdown == null) preview.availableMinutes?.let { KeyValue(stringResource(R.string.leave_balance_available), stringResource(R.string.leave_duration_minutes, it)) }
            preview.yearBreakdown?.forEach { row ->
                Text("${stringResource(R.string.leave_balance_year)}: ${row.year}", fontWeight = FontWeight.Medium)
                KeyValue(stringResource(R.string.leave_charged_duration), stringResource(R.string.leave_duration_minutes, row.chargeMinutes))
                KeyValue(stringResource(R.string.leave_balance_available), stringResource(R.string.leave_duration_minutes, row.availableMinutes))
            }
        }
        preview.funding?.let { funding -> DetailSection(inlineText(R.string.inline_leave_credit_details_18373d90), initiallyExpanded = true) { com.workpasshub.android.ui.entitlement.FundingCard(funding, saved = false) } }
        preview.blockers.forEachIndexed { index, blocker ->
            val code = (preview.eligibilityBlockers + preview.blockerCodes).filter { it.index == index }.singleOrNull()?.code
            val label = leaveEligibilityLabelId(blocker, code)
            Text(when { label != null -> stringResource(label); blocker.startsWith("entitlement_") -> com.workpasshub.android.ui.entitlement.entitlementLabel(blocker); blocker.startsWith("holiday_") -> com.workpasshub.android.ui.holiday.holidayLabel(blocker); else -> blocker }, color = MaterialTheme.colorScheme.error)
        }
        LeaveWorkflowRouteSummary(preview.workflowMatch, preview.routeName, preview.workflowName, preview.workflowNameTranslations)
        DetailSection(inlineText(R.string.inline_approval_path_36aa2221)) {
            LeaveStages(preview.stages, timezone, showDecisions = false)
        }
        DetailSection(inlineText(R.string.inline_daily_calculation_e82649b7)) {
            preview.dayExplanations?.let { com.workpasshub.android.ui.holiday.LeaveDayExplanations(it, saved = false, onOpen = onHoliday) }
            if (preview.calculationMode == "roster" && capability != null && policyId != null) rosterDisplaySegments(preview, capability, policyMode, policyId)?.let { RosterLeaveDetails(it) }
            else preview.segments.forEach { segment ->
                KeyValue(segment.date, "${minuteClock(segment.startMinute)}–${minuteClock(segment.endMinute)} · ${stringResource(R.string.leave_duration_minutes, segment.chargeMinutes)}")
            }
        }
        Text(stringResource(leaveUsageNoteId(preview.quotaMode)), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    } }
}

internal fun minuteClock(minutes: Int): String = "%02d:%02d".format(java.util.Locale.ROOT, minutes / 60, minutes % 60)
