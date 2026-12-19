package com.workpasshub.android.ui.planning

import com.workpasshub.android.R
import com.workpasshub.android.i18n.inlineText

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.workpasshub.android.data.*
import com.workpasshub.android.data.planning.*
import com.workpasshub.android.ui.*

@Composable fun PlanningScreen(model: WorkPassViewModel) {
    val state by model.planningController.state.collectAsStateWithLifecycle()
    val s=state ?: return; val c=model.planningController
    val listState=remember(s.view,s.runId,s.startOn,s.endOn,s.runs.page){LazyListState()}
    BackHandler(onBack=c::back)
    if(s.error!=null) AlertDialog(onDismissRequest=c::dismissError,title={Text(inlineText(R.string.inline_read_failed_bfbc3fb1))},text={Text(planningLabel(s.error!!))},confirmButton={TextButton(onClick=c::dismissError,modifier=Modifier.testTag("planning-error-close")){Text(inlineText(R.string.inline_close_6cf4a777))}})
    Surface { Column(Modifier.fillMaxSize().safeDrawingPadding()) {
        Row(Modifier.fillMaxWidth().padding(horizontal=12.dp),horizontalArrangement=Arrangement.SpaceBetween) {
            TextButton(onClick=c::back,modifier=Modifier.testTag("planning-back")){Text(inlineText(R.string.inline_back_5db5cac5))}
            TextButton(onClick=c::refresh,enabled=!s.loading,modifier=Modifier.testTag("planning-refresh")){Text(inlineText(R.string.inline_refresh_cba212b1))}
        }
        Column(Modifier.padding(horizontal=20.dp)){Text(inlineText(R.string.inline_personal_plan_forecast_3fd996e6),style=MaterialTheme.typography.headlineSmall);Text(s.companyName)}
        if(s.loading) LinearProgressIndicator(Modifier.fillMaxWidth().testTag("planning-loading"))
        Row(Modifier.padding(horizontal=20.dp),horizontalArrangement=Arrangement.spacedBy(8.dp)) {
            FilterChip(s.view==PlanningView.CURRENT,{c.current()},enabled=!s.loading,label={Text(inlineText(R.string.inline_current_1704d6ff))},modifier=Modifier.testTag("planning-current"))
            FilterChip(s.view!=PlanningView.CURRENT,{c.published()},enabled=!s.loading,label={Text(inlineText(R.string.inline_published_history_4ab7bb05))},modifier=Modifier.testTag("planning-published"))
        }
        LazyColumn(Modifier.testTag("planning-content"),state=listState,contentPadding=PaddingValues(20.dp),verticalArrangement=Arrangement.spacedBy(12.dp)) {
            item { Notice(inlineText(R.string.inline_planned_net_minutes_and_actual_canonical_u_cbd9753b)) }
            if(s.view==PlanningView.CURRENT || s.view==PlanningView.RUNS) item { PlanningRange(s,c) }
            if(s.unavailable || s.unsupported) item { Notice(planningLabel(if(s.unsupported) "unsupported" else "unavailable")) }
            when(s.view) {
                PlanningView.CURRENT -> s.forecast?.let { forecast(it) }
                PlanningView.RUNS -> {
                    if(!s.loading && !s.unavailable && !s.unsupported && s.configuration!=null && s.runs.items.isEmpty()) item { WorkspaceEmptyCard(inlineText(R.string.inline_no_published_personal_projections_in_this_cc564ff9)) }
                    items(s.runs.items,key={it.id}) { row -> Card { Column(Modifier.fillMaxWidth().padding(14.dp),verticalArrangement=Arrangement.spacedBy(6.dp)) {
                        Text(row.name,style=MaterialTheme.typography.titleMedium);Text(row.personName);Text("${row.startOn} → ${row.endOn}")
                        TextButton(onClick={c.openRun(row)},enabled=!s.loading,modifier=Modifier.testTag("planning-run-${row.id}")){Text(inlineText(R.string.inline_open_exact_published_projection_5f6aa90f))}
                    } } }
                    if(s.configuration!=null) item { Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceBetween) {
                        TextButton(onClick={c.published(s.runs.page-1)},enabled=!s.loading && s.runs.page>1,modifier=Modifier.testTag("planning-prev")){Text(inlineText(R.string.inline_previous_3438eb72))}
                        Text("${s.runs.page} / ${maxOf(1,(s.runs.total+s.runs.pageSize-1)/s.runs.pageSize)}")
                        TextButton(onClick={c.published(s.runs.page+1)},enabled=!s.loading && s.runs.page*s.runs.pageSize<s.runs.total,modifier=Modifier.testTag("planning-next")){Text(inlineText(R.string.inline_next_f9809aea))}
                    } }
                }
                PlanningView.RUN -> s.run?.let { run ->
                    item { Text(run.name,style=MaterialTheme.typography.titleLarge);Text(run.id,style=MaterialTheme.typography.bodySmall);Text(inlineText(R.string.inline_saved_personal_projection_only_hr_s_unpubl_a7998796)) }
                    run.profileReference?.let { profile -> item { Card { Column(Modifier.fillMaxWidth().padding(14.dp).testTag("planning-profile")) {
                        Text("${profile.name} · v${profile.revision}",style=MaterialTheme.typography.titleMedium)
                        KeyValue(inlineText(R.string.inline_minimum_rest_between_shifts_698cab49),planningMinutes(profile.definition.minRestMinutes))
                        KeyValue(inlineText(R.string.inline_maximum_consecutive_workdays_a4f0277b),profile.definition.maxConsecutiveDays?.toString() ?: inlineText(R.string.inline_disabled_46965a46))
                        KeyValue(inlineText(R.string.inline_day_plan_limit_1d900dc7),profile.definition.maxNetMinutesPerDay?.let(::planningMinutes) ?: inlineText(R.string.inline_disabled_46965a46))
                        KeyValue(inlineText(R.string.inline_week_plan_limit_46c2e8b7),profile.definition.maxNetMinutesPerWeek?.let(::planningMinutes) ?: inlineText(R.string.inline_disabled_46965a46))
                        KeyValue(inlineText(R.string.inline_month_plan_limit_f7657dba),profile.definition.maxNetMinutesPerMonth?.let(::planningMinutes) ?: inlineText(R.string.inline_disabled_46965a46))
                        Text(inlineText(R.string.inline_these_are_saved_company_choices_not_statut_d3c297a8))
                    } } } }
                    forecast(run.forecast)
                    item { Text(inlineText(R.string.inline_published_choices_and_their_current_lifecy_c5b6630a),style=MaterialTheme.typography.titleMedium) }
                    items(run.choices,key={it.id}) { choice -> Card { Column(Modifier.fillMaxWidth().padding(14.dp),verticalArrangement=Arrangement.spacedBy(6.dp)) {
                        Text(choice.businessDate);Text(choice.siteName);Text("${choice.shiftName} · v${choice.shiftRevision}");Text(planningLabel(choice.kind))
                        choice.currentLifecycle?.let { Text(planningLabel(it)) }
                        choice.currentlySelected?.let { Text(if(it) inlineText(R.string.inline_currently_selected_source_30e865b9) else inlineText(R.string.inline_not_the_currently_selected_source_2194d299)) }
                        PlanningRule(choice.businessDate,choice.effectiveRule)
                        if(choice.exactSource!=null) TextButton(onClick={c.source(choice)},enabled=!s.loading,modifier=Modifier.testTag("planning-source-${choice.id}")){Text(inlineText(R.string.inline_read_exact_schedule_source_c886599a))}
                    } } }
                }
                PlanningView.SOURCE -> s.source?.let { source -> item {
                    Text(source.businessDate);Text(source.source.label);Text(planningLabel(source.lifecycle));Text(source.source.id,style=MaterialTheme.typography.bodySmall)
                    source.rule?.let { PlanningRule(source.businessDate,it) }
                    // Management reason and whole-plan action capabilities intentionally have no mobile rendering.
                } }
            }
        }
    } }
}
@Composable private fun PlanningRange(s: PlanningState,c: PlanningController) {
    var start by remember(s.startOn){mutableStateOf(s.startOn)};var end by remember(s.endOn){mutableStateOf(s.endOn)}
    Column(verticalArrangement=Arrangement.spacedBy(6.dp)) {
        OutlinedTextField(start,{start=it},enabled=!s.loading,label={Text(inlineText(R.string.inline_start_date_yyyy_mm_dd_4f5234f4))},singleLine=true,modifier=Modifier.fillMaxWidth().testTag("planning-start"))
        OutlinedTextField(end,{end=it},enabled=!s.loading,label={Text(inlineText(R.string.inline_end_date_yyyy_mm_dd_b517acd8))},singleLine=true,modifier=Modifier.fillMaxWidth().testTag("planning-end"))
        TextButton(onClick={c.range(start.trim(),end.trim())},enabled=!s.loading,modifier=Modifier.testTag("planning-range-apply")){Text(inlineText(R.string.inline_read_this_period_eb37ee42))}
    }
}
private fun LazyListScope.forecast(f: PlanningForecast) {
    item {
        Text(f.personName,style=MaterialTheme.typography.titleLarge);Text("${f.startOn} → ${f.endOn} · ${f.timezone}")
        Text(if(f.snapshot) inlineText(R.string.inline_frozen_published_forecast_0a6353f6) else inlineText(R.string.inline_current_plan_forecast_4e9d2459),Modifier.testTag("planning-basis"))
        f.sourceCurrent?.let { Text(if(it) inlineText(R.string.inline_sources_still_match_c85b6d0c) else inlineText(R.string.inline_sources_have_changed_saved_values_remain_h_d1af3033),Modifier.testTag("planning-source-current")) }
        Text(inlineText(R.string.inline_planned_net_minutes_2c84e64a)+planningMinutes(f.plannedNetMinutes),Modifier.testTag("planning-net"),style=MaterialTheme.typography.titleMedium)
        Text(inlineText(R.string.inline_company_local_clock_minutes_this_does_not_d58db0ee))
    }
    items(f.issues) { issue -> Notice((issue.businessDate?.let { "$it · " } ?: "")+planningLabel(issue.code)) }
    items(f.windows) { window -> Card { Column(Modifier.fillMaxWidth().padding(12.dp)) {
        Text("${planningLabel(window.window)} · ${window.startOn} → ${window.endOn}")
        KeyValue(inlineText(R.string.inline_planned_net_f266ee83),planningMinutes(window.plannedNetMinutes))
        KeyValue(inlineText(R.string.inline_plan_limit_8de6be6d),window.maximumNetMinutes?.let(::planningMinutes) ?: inlineText(R.string.inline_no_plan_limit_selected_96ef1b9a))
        KeyValue(inlineText(R.string.inline_above_plan_limit_dfee2c1e),if(window.maximumNetMinutes==null) inlineText(R.string.inline_not_applicable_506e2123) else planningMinutes(window.overByMinutes))
        if(!window.complete) Text(inlineText(R.string.inline_incomplete_window_no_complete_total_97cd7d88))
    } } }
    item { Text(inlineText(R.string.inline_current_actual_usage_separate_reference_0e7f6595),style=MaterialTheme.typography.titleMedium);Text(planningLabel(f.actualUsage.status),Modifier.testTag("planning-actual-status"))
        Text(inlineText(R.string.inline_read_at_e1a15dff)+attendanceTime(f.actualUsage.observedAt,f.timezone))
        if(f.snapshot) Text(inlineText(R.string.inline_the_plan_above_is_frozen_at_publication_ac_db78dbde))
        f.actualUsage.enforcementStage?.let { Text(inlineText(R.string.inline_policy_stage_bee1ee03)+planningLabel(it)) }
        if(f.actualUsage.countedStatuses.isNotEmpty()) Text(inlineText(R.string.inline_counted_states_d4af46eb)+f.actualUsage.countedStatuses.joinToString { planningLabel(it) })
        f.actualUsage.policyRevision?.let { Text(inlineText(R.string.inline_actual_policy_revision_5e90746c)+it) }
    }
    items(f.actualUsage.windows) { window -> Card { Column(Modifier.fillMaxWidth().padding(12.dp)) {
        Text("${planningLabel(window.window)} · ${window.startOn} → ${window.endOn}");Text(planningLabel(window.metric))
        KeyValue(inlineText(R.string.inline_actual_minutes_58c780d0),planningMinutes(window.actualMinutes));KeyValue(inlineText(R.string.inline_actual_policy_limit_51107178),planningMinutes(window.maximumMinutes))
    } } }
    item { Text(inlineText(R.string.inline_plan_by_actual_local_date_98459a9b),style=MaterialTheme.typography.titleMedium) }
    items(f.days,key={"day:"+it.date}) { day -> Column {
        Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceBetween) { Text(day.date);Text(if(day.status=="known") planningMinutes(day.plannedNetMinutes) else planningLabel(day.status),Modifier.testTag("planning-day-${day.date}")) }
        day.issueCodes.forEach { Text(planningLabel(it),style=MaterialTheme.typography.bodySmall) }
        day.calendar?.let { ScheduleCalendarLabel(it) }
    } }
}
@Composable private fun PlanningRule(date:String,rule:ScheduleDayRule) {
    if(rule.startMinute!=null && rule.endMinute!=null) Text("${scheduleMoment(date,rule.startMinute)} → ${scheduleMoment(date,rule.endMinute)}")
    Text(inlineText(R.string.inline_breaks_within_this_shift_not_minimum_rest_ce19aca6))
    if(rule.breaks.isEmpty()) Text(inlineText(R.string.inline_no_fixed_breaks_recorded_60f816ee))
    rule.breaks.forEach { Text("${scheduleMoment(date,it.startMinute)} → ${scheduleMoment(date,it.endMinute)}") }
}
