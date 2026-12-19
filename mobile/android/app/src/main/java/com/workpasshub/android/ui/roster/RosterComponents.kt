package com.workpasshub.android.ui.roster

import com.workpasshub.android.i18n.configuredText
import com.workpasshub.android.R
import com.workpasshub.android.i18n.inlineText

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.workpasshub.android.data.*
import com.workpasshub.android.ui.*

internal fun rosterLabel(code: String): String = when(code) {
    "day_override" -> inlineText(R.string.inline_person_day_exception_03ab868d)
    "person" -> inlineText(R.string.inline_personal_schedule_9dfc7403)
    "team" -> inlineText(R.string.inline_team_schedule_597bcee3)
    "site" -> inlineText(R.string.inline_site_schedule_f7a3ef9d)
    "scheduled" -> inlineText(R.string.inline_scheduled_544892a2)
    "unassigned" -> inlineText(R.string.inline_unassigned_4728acaf)
    "conflict" -> inlineText(R.string.inline_conflicting_schedules_no_rule_selected_3f69e221)
    "outside_scope" -> inlineText(R.string.inline_outside_current_access_scope_2819b845)
    "no_source" -> inlineText(R.string.inline_no_schedule_source_configured_a646bc7d)
    "explicit" -> inlineText(R.string.inline_explicitly_unassigned_by_a_day_exception_6a549d38)
    "active" -> inlineText(R.string.inline_active_source_c98feaa1)
    "replaced" -> inlineText(R.string.inline_replaced_source_3cae1dab)
    "withdrawn" -> inlineText(R.string.inline_withdrawn_source_b8fa9100)
    "cancelled" -> inlineText(R.string.inline_cancelled_source_80ec47e9)
    "schedule_snapshot" -> inlineText(R.string.inline_saved_manual_simulation_e677f893)
    "attendance_calculation" -> inlineText(R.string.inline_saved_attendance_calculation_09a257a4)
    "record_unavailable" -> inlineText(R.string.inline_this_record_is_no_longer_available_within_de9b2f9c)
    "invalid_response" -> inlineText(R.string.inline_the_server_returned_an_unexpected_record_r_bd04ff24)
    "request_failed" -> inlineText(R.string.inline_cannot_load_the_record_check_your_connecti_9ed3ff59)
    else -> inlineText(R.string.inline_additional_server_condition_contact_hr_for_c91d5555)
}

@Composable internal fun RosterSummary(source: RosterScheduleSource?, control: RosterDayControl?, historical: Boolean = false) {
    if (source == null && control == null) {
        if (historical) Notice(inlineText(R.string.inline_this_older_saved_record_has_no_roster_sour_caf0b692))
        return
    }
    Card(Modifier.fillMaxWidth().testTag("roster-summary")) { Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(if(historical)inlineText(R.string.inline_roster_source_at_save_time_85bcc6f9)else inlineText(R.string.inline_resolved_schedule_source_6ade29b5), style = MaterialTheme.typography.titleSmall)
        source?.let {
            Text(rosterLabel(it.status), Modifier.testTag("roster-status"))
            it.unassignedReason?.let { reason -> Text(rosterLabel(reason)) }
            it.selected?.let { selected -> RosterSourceSummary(selected) }
            if(it.status == "conflict") Notice(inlineText(R.string.inline_1_s_candidates_exist_at_the_highest_level_f582e0a0, it.highestCandidateCount))
            if(it.shadowedCandidateCount > 0) Text(inlineText(R.string.inline_lower_priority_candidates_1_s_72b08e00, it.shadowedCandidateCount), style=MaterialTheme.typography.bodySmall)
            Text(inlineText(R.string.inline_resolver_70aa4a21) + it.resolverVersion, style=MaterialTheme.typography.labelSmall)
        }
        control?.let {
            Text(if(it.locked)inlineText(R.string.inline_schedule_day_locked_e3600c53)else inlineText(R.string.inline_schedule_day_not_locked_dd008eb9), Modifier.testTag("roster-lock"))
            if(it.locked || it.protectionCodes.isNotEmpty()) Notice(inlineText(R.string.inline_this_protects_schedule_changes_it_does_not_36837ebf))
            it.protectionCodes.forEach { code -> Text(rosterProtectionLabel(code)) }
            it.reason?.takeIf(String::isNotBlank)?.let { reason -> Text(reason) }
            Text(inlineText(R.string.inline_day_control_version_647799bf) + it.version, style=MaterialTheme.typography.labelSmall)
        }
    } }
}

@Composable internal fun RosterSourceSummary(source: RosterSelectedSource) {
    Text(rosterLabel(source.kind), Modifier.testTag("roster-source-kind"))
    if(source.label.isNotBlank()) Text(configuredText(source.label, source.labelTranslations))
    Text("${source.id} · v${source.version}", style=MaterialTheme.typography.bodySmall)
    source.planRevision?.let { Text(inlineText(R.string.inline_plan_revision_ebf6a378) + it, style=MaterialTheme.typography.bodySmall) }
    source.shiftRevision?.let { Text(inlineText(R.string.inline_shift_revision_c7c536ce) + it, style=MaterialTheme.typography.bodySmall) }
    source.plannedSiteId?.let { Text(inlineText(R.string.inline_planned_site_id_ec6c608c)+it,style=MaterialTheme.typography.bodySmall) }
    source.planningRunId?.let { Text(inlineText(R.string.inline_published_suggestion_source_fc8194e3)+it,style=MaterialTheme.typography.bodySmall) }
}

@Composable internal fun RosterRule(date: String, rule: ScheduleDayRule?) {
    if(rule == null) return
    Text(scheduleDayType(rule.dayType), style=MaterialTheme.typography.titleSmall)
    if(rule.startMinute != null && rule.endMinute != null) Text("${scheduleMoment(date,rule.startMinute)} → ${scheduleMoment(date,rule.endMinute)}", Modifier.testTag("roster-rule-interval"))
    Text(inlineText(R.string.inline_break_intervals_3621a9a0), style=MaterialTheme.typography.labelLarge)
    if(rule.breaks.isEmpty()) Text(inlineText(R.string.inline_no_fixed_break_interval_1324fc23))
    rule.breaks.forEach { Text("${scheduleMoment(date,it.startMinute)} → ${scheduleMoment(date,it.endMinute)}") }
}

internal fun rosterProtectionLabel(code: String): String = when(code) {
    "day_locked" -> inlineText(R.string.inline_the_schedule_day_is_locked_443419ce)
    "payroll_frozen" -> inlineText(R.string.inline_an_approved_payroll_protects_this_schedule_b802fc06)
    "attendance_adopted" -> inlineText(R.string.inline_submitted_or_approved_timesheets_use_this_8e95b8c2)
    "attendance_draft" -> inlineText(R.string.inline_an_attendance_derived_draft_must_be_handle_e7a3de24)
    "manual_draft" -> inlineText(R.string.inline_an_independent_manual_draft_exists_resched_bd727235)
    else -> inlineText(R.string.inline_schedule_changes_are_protected_by_server_p_5d2eda37)
}
