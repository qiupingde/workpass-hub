package com.workpasshub.android.ui.roster

import com.workpasshub.android.R
import com.workpasshub.android.i18n.inlineText

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.workpasshub.android.data.*
import com.workpasshub.android.data.attendance.*
import com.workpasshub.android.ui.*
import kotlinx.serialization.json.*

@Composable fun RosterScreen(model: WorkPassViewModel) {
    val c=model.rosterController
    val state=c.state.collectAsStateWithLifecycle().value ?: return
    BackHandler(onBack=c::back)
    state.error?.let { AlertDialog(onDismissRequest=c::dismissError,title={Text(inlineText(R.string.inline_unable_to_load_record_0504188d))},text={Text(if(it in listOf("record_unavailable","invalid_response","request_failed"))rosterLabel(it)else it)},confirmButton={TextButton(onClick=c::dismissError){Text(inlineText(R.string.inline_ok_3215dae8))}}) }
    Surface(Modifier.fillMaxSize()) { Column(Modifier.safeDrawingPadding()) {
        Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceBetween) {
            TextButton(onClick=c::back,modifier=Modifier.testTag("roster-back")){Text(inlineText(R.string.inline_back_5db5cac5))}
            if(state.view==RosterView.DAY)TextButton(onClick={c.history()},enabled=!state.loading,modifier=Modifier.testTag("roster-independent-history")){Text(inlineText(R.string.inline_history_22123905))}
            TextButton(onClick=c::refresh,enabled=!state.loading,modifier=Modifier.testTag("roster-refresh")){Text(inlineText(R.string.inline_refresh_cba212b1))}
        }
        Column(Modifier.padding(horizontal=20.dp)) {Text(inlineText(R.string.inline_schedule_source_and_history_cb9fc5c2),style=MaterialTheme.typography.headlineSmall);Text(state.companyName);Text(state.businessDate)}
        if(state.loading)LinearProgressIndicator(Modifier.fillMaxWidth().testTag("roster-loading"))
        if(state.unavailable)Notice(rosterLabel("record_unavailable"))
        val currentSource = when(state.view) { RosterView.DAY -> state.day?.scheduleSource?.selected; RosterView.SOURCE -> state.source?.source; else -> null }
        currentSource?.planningRunId?.let { runId -> TextButton(onClick={model.planningController.openPublished(state.personId,state.businessDate,runId)},enabled=!state.loading,modifier=Modifier.testTag("roster-published-planning")){Text(inlineText(R.string.inline_read_published_personal_forecast_2b766324))} }
        when(state.view) {
            RosterView.DAY -> RosterDayScreen(state,c)
            RosterView.SOURCE -> RosterSourceScreen(state)
            RosterView.HISTORY -> RosterHistoryScreen(state,c)
            RosterView.SNAPSHOT -> RosterSnapshotScreen(state)
            RosterView.CALCULATION -> RosterCalculationScreen(state)
        }
    } }
}

@Composable private fun RosterDayScreen(s: RosterViewState,c: RosterController) {
    val day=s.day ?: return
    if(day.scheduleSource.status=="outside_scope"){Notice(rosterLabel("outside_scope"));return}
    LazyColumn(Modifier.testTag("roster-day"),contentPadding=PaddingValues(20.dp),verticalArrangement=Arrangement.spacedBy(12.dp)) {
        item {Text(day.personName,style=MaterialTheme.typography.titleMedium);Text(day.timezone)}
        item {RosterSummary(day.scheduleSource,day.dayControl)}
        day.calendar?.let { calendar -> items(calendar, key = { "calendar:" + it.date }) { ScheduleCalendarLabel(it) } }
        if(day.scheduleSource.status=="scheduled")item {RosterRule(day.businessDate,day.rule)}
        if(day.actualDates.isNotEmpty())item {Text(if(day.rule!=null)inlineText(R.string.inline_actual_dates_covered_by_the_selected_rule_f3b1fbcc)else inlineText(R.string.inline_actual_dates_checked_for_this_day_3090f7c0),style=MaterialTheme.typography.labelLarge);day.actualDates.forEach {Text(it)}}
        day.scheduleSource.selected?.let { selected -> if(selected.mayOpen)item {Button(onClick={c.source(selected)},enabled=!s.loading,modifier=Modifier.testTag("roster-open-selected")){Text(inlineText(R.string.inline_open_exact_source_f306dfb3))}} }
        if(day.canReadHistory)item {OutlinedButton(onClick={c.history()},enabled=!s.loading,modifier=Modifier.testTag("roster-open-history")){Text(inlineText(R.string.inline_saved_history_for_this_day_2008328a))}}
        if(day.canReadHistory&&day.latestSnapshotId!=null)item {TextButton(onClick=c::latestSnapshot,enabled=!s.loading,modifier=Modifier.testTag("roster-latest-snapshot")){Text(inlineText(R.string.inline_latest_saved_simulation_710cb0cc))}}
        if(day.canReadHistory&&day.latestCalculationId!=null)item {TextButton(onClick=c::latestCalculation,enabled=!s.loading,modifier=Modifier.testTag("roster-latest-calculation")){Text(inlineText(R.string.inline_latest_saved_attendance_calculation_770281bd))}}
        if(day.candidates.isNotEmpty())item {Text(inlineText(R.string.inline_authorized_source_candidates_e4c671d8),style=MaterialTheme.typography.titleSmall);Notice(inlineText(R.string.inline_candidates_are_not_a_team_member_list_only_99d4dd38))}
        items(day.candidates,key={it.recordType+":"+it.id}) { source -> Card(Modifier.fillMaxWidth()) {Column(Modifier.padding(12.dp),verticalArrangement=Arrangement.spacedBy(8.dp)) {
            RosterSourceSummary(source)
            if(source.mayOpen)TextButton(onClick={c.source(source)},enabled=!s.loading,modifier=Modifier.testTag("roster-source-${source.id}")){Text(inlineText(R.string.inline_read_this_person_s_source_169bf51d))}
            else Text(inlineText(R.string.inline_source_details_are_restricted_contact_hr_bb1cf914))
        }} }
    }
}
@Composable private fun RosterSourceScreen(s: RosterViewState) {
    val source=s.source ?: return
    LazyColumn(Modifier.testTag("roster-source-detail"),contentPadding=PaddingValues(20.dp),verticalArrangement=Arrangement.spacedBy(12.dp)) {
        item {RosterSourceSummary(source.source);Text(rosterLabel(source.lifecycle))}
        item {RosterRule(source.businessDate,source.rule)}
        source.publishedAt?.takeIf {it>0}?.let { at -> item {Text(inlineText(R.string.inline_published_422ebcd4)+attendanceTime(at,s.day?.timezone ?: s.timezone))} }
        source.reason?.takeIf(String::isNotBlank)?.let { reason -> item {Text(reason)} }
        item {Notice(inlineText(R.string.inline_this_is_the_authorized_source_for_one_pers_1ca2ce85))}
    }
}
@Composable private fun RosterHistoryScreen(s: RosterViewState,c: RosterController) {
    LazyColumn(Modifier.testTag("roster-history"),contentPadding=PaddingValues(20.dp),verticalArrangement=Arrangement.spacedBy(12.dp)) {
        item {Notice(inlineText(R.string.inline_each_saved_record_is_checked_against_your_ada8b443))}
        if(s.history.items.isEmpty()&&!s.loading)item {WorkspaceEmptyCard(inlineText(R.string.inline_no_saved_history_available_d86e5702))}
        items(s.history.items,key={it.type+":"+it.id}) { entry -> Card(Modifier.fillMaxWidth()) {Column(Modifier.padding(12.dp)) {
            Text(rosterLabel(entry.type));Text(entry.id,style=MaterialTheme.typography.bodySmall)
            if(entry.createdAt>0)Text(attendanceTime(entry.createdAt,s.day?.timezone ?: s.timezone))
            if(entry.canOpenRecord&&entry.type in listOf("schedule_snapshot","attendance_calculation"))TextButton(onClick={c.openHistory(entry)},enabled=!s.loading,modifier=Modifier.testTag("roster-history-${entry.id}")){Text(inlineText(R.string.inline_open_exact_saved_record_e42b9bdc))}
            else Text(inlineText(R.string.inline_details_unavailable_within_current_access_bdf8f0d4))
        }} }
        item {Row(horizontalArrangement=Arrangement.spacedBy(12.dp)) {
            TextButton(onClick={c.history(s.history.page-1)},enabled=!s.loading&&s.history.page>1,modifier=Modifier.testTag("roster-history-previous")){Text(inlineText(R.string.inline_previous_3438eb72))}
            Text("${s.history.page} · ${s.history.total}",Modifier.padding(top=12.dp))
            TextButton(onClick={c.history(s.history.page+1)},enabled=!s.loading&&s.history.page*s.history.pageSize<s.history.total,modifier=Modifier.testTag("roster-history-next")){Text(inlineText(R.string.inline_next_f9809aea))}
        }}
    }
}
@Composable private fun RosterSnapshotScreen(s: RosterViewState) {
    val value=s.snapshot ?: return
    LazyColumn(Modifier.testTag("roster-snapshot"),contentPadding=PaddingValues(20.dp),verticalArrangement=Arrangement.spacedBy(12.dp)) {
        item {Text(rosterLabel("schedule_snapshot"),style=MaterialTheme.typography.titleMedium);Text(value.personName);Text(value.id);Text(attendanceTime(value.createdAt,value.preview.timezone));Notice(inlineText(R.string.inline_read_only_saved_simulation_these_are_the_i_862efdfc))}
        item {SchedulePreviewCard(value.preview,historical=true)}
    }
}
@Composable private fun RosterCalculationScreen(s: RosterViewState) {
    val value=s.calculation ?: return
    val metadata=attendanceJson.decodeFromJsonElement<AttendanceCalculationMetadata>(value)
    val preview=attendanceSchedulePreview(value)
    LazyColumn(Modifier.testTag("roster-calculation"),contentPadding=PaddingValues(20.dp),verticalArrangement=Arrangement.spacedBy(12.dp)) {
        item {Text(rosterLabel("attendance_calculation"),style=MaterialTheme.typography.titleMedium);Text(preview.personName);Text(metadata.id.orEmpty());Notice(inlineText(R.string.inline_read_only_result_at_save_time_current_perm_9ce096b4))}
        metadata.sourceCurrent?.let { current -> item {Notice(if(current)inlineText(R.string.inline_source_evidence_is_still_current_808afe40)else inlineText(R.string.inline_source_evidence_changed_recalculate_before_1657fe03))} }
        item {value["elapsedMinutes"]?.let {Text(inlineText(R.string.inline_utc_elapsed_minutes_c67fe26a)+if(it is JsonNull)"—"else it.jsonPrimitive.content)};SchedulePreviewCard(preview,historical=true)}
    }
}
