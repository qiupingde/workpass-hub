package com.workpasshub.android.ui

import com.workpasshub.android.i18n.inlineText

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.workpasshub.android.R
import com.workpasshub.android.data.*

@Composable internal fun SchedulePreviewCard(preview: SchedulePreview, historical: Boolean = false) {
    Card(Modifier.fillMaxWidth().testTag("schedule-preview")) { Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(if (preview.source.kind == "attendance_evidence") inlineText(R.string.inline_attendance_evidence_calculation_a319f2e6) else stringResource(R.string.schedule_preview), style = MaterialTheme.typography.titleLarge)
        Text(stringResource(if (preview.status == "ready") R.string.schedule_status_ready else R.string.schedule_status_blocked), color = if (preview.status == "ready") MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.error)
        preview.blockers.forEach { Text(scheduleCodeLabel(it), color = MaterialTheme.colorScheme.error) }
        preview.warnings.forEach { Notice(scheduleCodeLabel(it)) }
        listOf(R.string.schedule_planned to preview.plannedMinutes, R.string.schedule_expected to preview.expectedMinutes, R.string.schedule_observed_total to preview.observedMinutes, R.string.schedule_net_observed to preview.netObservedMinutes).forEach { (name, value) -> KeyValue(stringResource(name), value?.let { stringResource(R.string.leave_duration_minutes, it) } ?: stringResource(R.string.schedule_not_calculated)) }
        Box(Modifier.testTag("schedule-delta")) { KeyValue(stringResource(R.string.schedule_rounding_delta), preview.roundingDeltaMinutes?.let { (if (it > 0) "+" else "") + stringResource(R.string.leave_duration_minutes, it) } ?: stringResource(R.string.schedule_not_calculated), strong = true) }
        val raw = preview.rawBuckets; val rounded = preview.buckets
        if (raw != null && rounded != null) {
            HorizontalDivider()
            Row(Modifier.fillMaxWidth()) { Spacer(Modifier.weight(1.4f)); Text(stringResource(R.string.schedule_raw), Modifier.weight(1f), style = MaterialTheme.typography.labelMedium); Text(stringResource(R.string.schedule_rounded), Modifier.weight(1f), style = MaterialTheme.typography.labelMedium) }
            val rows = listOf(
                Triple(R.string.schedule_normal, raw.normalMinutes, rounded.normalMinutes), Triple(R.string.schedule_early_ot, raw.earlyOvertimeMinutes, rounded.earlyOvertimeMinutes),
                Triple(R.string.schedule_late_ot, raw.lateOvertimeMinutes, rounded.lateOvertimeMinutes), Triple(R.string.schedule_rest_minutes, raw.restDayMinutes, rounded.restDayMinutes),
                Triple(R.string.schedule_holiday_minutes, raw.publicHolidayMinutes, rounded.publicHolidayMinutes), Triple(R.string.schedule_nonwork_minutes, raw.nonWorkingDayMinutes, rounded.nonWorkingDayMinutes),
                Triple(R.string.schedule_unconfirmed_early, raw.unconfirmedEarlyMinutes, rounded.unconfirmedEarlyMinutes), Triple(R.string.schedule_unconfirmed_late, raw.unconfirmedLateMinutes, rounded.unconfirmedLateMinutes),
                Triple(R.string.schedule_break_minutes, raw.breakMinutes, rounded.breakMinutes), Triple(R.string.schedule_leave_overlap, raw.leaveOverlapMinutes, rounded.leaveOverlapMinutes),
                Triple(R.string.schedule_late_arrival, raw.lateArrivalMinutes, rounded.lateArrivalMinutes), Triple(R.string.schedule_early_departure, raw.earlyDepartureMinutes, rounded.earlyDepartureMinutes),
            )
            rows.forEach { (name, before, after) -> Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) { Text(stringResource(name), Modifier.weight(1.4f), style = MaterialTheme.typography.bodySmall); Text(stringResource(R.string.leave_duration_minutes, before), Modifier.weight(1f).testTag("schedule-raw-$name"), style = MaterialTheme.typography.bodySmall); Text(stringResource(R.string.leave_duration_minutes, after), Modifier.weight(1f).testTag("schedule-rounded-$name"), style = MaterialTheme.typography.bodySmall) } }
        }
        Text(stringResource(R.string.schedule_sources), fontWeight = FontWeight.SemiBold)
        com.workpasshub.android.ui.roster.RosterSummary(preview.source.scheduleSource, preview.source.dayControl, historical)
        preview.effectiveRosterRule()?.let { com.workpasshub.android.ui.roster.RosterRule(preview.businessDate, it) }
        preview.source.shiftRevision?.let { Text(stringResource(R.string.schedule_rule_version, preview.shift?.definition?.name.orEmpty(), it)) }
        preview.source.assignmentVersion?.let { Text(stringResource(R.string.schedule_assignment_version, it)) }
        Text(stringResource(R.string.schedule_calendar_version, preview.source.calendarVersion))
        preview.calendar.forEach { ScheduleCalendarLabel(it) }
        preview.source.approvedLeave.forEach { Text("${it.id} · v${it.version}\n${scheduleMoment(it.date, it.startMinute)} → ${scheduleMoment(it.date, it.endMinute)}", style = MaterialTheme.typography.bodySmall) }
        preview.shift?.definition?.let { definition ->
            Text(stringResource(R.string.schedule_rule_settings), fontWeight = FontWeight.SemiBold)
            listOf(R.string.schedule_early_ot to definition.earlyOvertime, R.string.schedule_late_ot to definition.lateOvertime, R.string.schedule_rest_minutes to definition.restDay, R.string.schedule_holiday_minutes to definition.publicHoliday).forEach { (name, rule) ->
                Text(stringResource(name), style = MaterialTheme.typography.labelLarge)
                Text(stringResource(R.string.schedule_minimum_rounding, rule.minimumMinutes, rule.roundingMinutes, stringResource(when (rule.rounding) { "floor" -> R.string.schedule_round_floor; "ceil" -> R.string.schedule_round_ceil; else -> R.string.schedule_round_nearest })), style = MaterialTheme.typography.bodySmall)
            }
            Text(stringResource(R.string.schedule_grace, definition.lateGraceMinutes, definition.earlyLeaveGraceMinutes), style = MaterialTheme.typography.bodySmall)
            definition.maxWorkMinutes?.let { Text(stringResource(R.string.schedule_limit, it), style = MaterialTheme.typography.bodySmall) }
        }
        Text(stringResource(R.string.schedule_explanation), fontWeight = FontWeight.SemiBold)
        preview.trace.forEach { trace ->
            Text(trace.detail?.takeIf { it.isNotBlank() } ?: scheduleTraceLabel(trace.code), style = MaterialTheme.typography.bodySmall)
            if (trace.minutes != null || trace.date != null) Text(listOfNotNull(trace.date, trace.minutes?.let { stringResource(R.string.leave_duration_minutes, it) }).joinToString(" · "), style = MaterialTheme.typography.labelSmall)
        }
        Text(if (preview.source.kind == "attendance_evidence") inlineText(R.string.inline_uses_effective_server_evidence_and_approve_1b47ea9d) else stringResource(R.string.schedule_simulation_notice), style = MaterialTheme.typography.bodySmall)
    } }
}

@Composable internal fun scheduleCodeLabel(code: String) = if (code == "approved_manual_correction") attendanceLabel(code) else stringResource(when (code) {
    "missing_observations" -> R.string.schedule_code_missing_observations
    "no_assignment" -> R.string.schedule_code_no_assignment
    "assignment_conflict" -> R.string.schedule_code_assignment_conflict
    "outside_scope" -> R.string.schedule_code_outside_scope
    "shift_not_effective" -> R.string.schedule_code_shift_not_effective
    "calendar_unconfigured" -> R.string.schedule_code_calendar_unconfigured
    "missing_calendar_day" -> R.string.schedule_code_missing_calendar_day
    "approved_leave_overlap" -> R.string.schedule_code_approved_leave_overlap
    "unconfirmed_early_overtime" -> R.string.schedule_code_unconfirmed_early_overtime
    "unconfirmed_late_overtime" -> R.string.schedule_code_unconfirmed_late_overtime
    "max_work_exceeded" -> R.string.schedule_code_max_work_exceeded
    "worked_through_fixed_break" -> R.string.schedule_code_worked_through_fixed_break
    "no_work_observations" -> R.string.schedule_code_no_work_observations
    else -> R.string.schedule_notice_unknown
})
@Composable internal fun scheduleTraceLabel(code: String) = stringResource(when (code) {
    "planned_minutes" -> R.string.schedule_trace_planned_minutes
    "observed_union" -> R.string.schedule_trace_observed_union
    "break_union" -> R.string.schedule_trace_break_union
    "actual_breaks_replace_fixed" -> R.string.schedule_trace_actual_breaks_replace_fixed
    "leave_deduction" -> R.string.schedule_trace_leave_deduction
    "holiday_suspension" -> R.string.schedule_trace_holiday_suspension
    "calendar_day_split" -> R.string.schedule_trace_calendar_day_split
    "early_minimum" -> R.string.schedule_trace_early_minimum
    "late_minimum" -> R.string.schedule_trace_late_minimum
    "rest_minimum" -> R.string.schedule_trace_rest_minimum
    "holiday_minimum" -> R.string.schedule_trace_holiday_minimum
    "early_rounding" -> R.string.schedule_trace_early_rounding
    "late_rounding" -> R.string.schedule_trace_late_rounding
    "rest_rounding" -> R.string.schedule_trace_rest_rounding
    "holiday_rounding" -> R.string.schedule_trace_holiday_rounding
    "grace_anomaly_only" -> R.string.schedule_trace_grace_anomaly_only
    else -> R.string.schedule_trace_unknown
})
