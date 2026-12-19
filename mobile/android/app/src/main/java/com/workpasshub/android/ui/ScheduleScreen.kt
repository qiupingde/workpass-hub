package com.workpasshub.android.ui

import com.workpasshub.android.i18n.inlineText

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.workpasshub.android.R
import com.workpasshub.android.data.*
import java.time.DayOfWeek
import java.time.YearMonth
import java.time.format.TextStyle

@OptIn(ExperimentalMaterial3Api::class)
@Composable internal fun ScheduleScreen(state: WorkPassState, model: WorkPassViewModel) {
    val screen = state.schedule ?: return
    val controller = model.scheduleController
    val back = { if (screen.draft != null) controller.closeSimulation() else model.closeSchedule() }
    BackHandler(enabled = !state.busy, onBack = back)
    Scaffold(topBar = { TopAppBar(title = { Text(stringResource(if (screen.draft == null) R.string.schedule_title else R.string.schedule_simulate)) },
        navigationIcon = { IconButton(onClick = back, enabled = !state.busy, modifier = Modifier.testTag("schedule-back")) { Icon(Icons.AutoMirrored.Filled.ArrowBack, stringResource(R.string.back)) } },
        actions = { if (screen.draft == null) IconButton(onClick = { controller.refresh() }, enabled = !state.busy, modifier = Modifier.testTag("schedule-refresh")) { Icon(Icons.Default.Refresh, stringResource(R.string.refresh)) } }) }) { padding ->
        Column(Modifier.padding(padding).fillMaxSize()) {
            if (state.busy) LinearProgressIndicator(Modifier.fillMaxWidth())
            if (screen.draft != null) ScheduleSimulation(screen, state.busy, controller)
            else ScheduleOverview(screen, state.busy, controller, model, state.boot?.membership?.personId)
        }
    }
}

@Composable private fun ScheduleOverview(screen: ScheduleViewState, busy: Boolean, controller: ScheduleController, model: WorkPassViewModel, ownPersonId: String?) {
    var peopleOpen by remember { mutableStateOf(false) }
    LazyColumn(Modifier.testTag("schedule-list"), contentPadding = PaddingValues(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        if (screen.unavailable || screen.configuration?.canRead == false) item { Notice(stringResource(R.string.schedule_unavailable)) }
        screen.configuration?.let { config ->
            item { Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (config.personId != null) FilterChip(screen.scope == ScheduleScope.MINE, { controller.selectScope(ScheduleScope.MINE) }, enabled = !busy, label = { Text(stringResource(R.string.schedule_mine)) }, modifier = Modifier.testTag("schedule-mine"))
                if (config.canReadTeam) FilterChip(screen.scope == ScheduleScope.TEAM, { controller.selectScope(ScheduleScope.TEAM) }, enabled = !busy, label = { Text(stringResource(R.string.schedule_team)) }, modifier = Modifier.testTag("schedule-team"))
            } }
            item { MonthSelector(screen.month, controller::selectMonth, !busy) }
            item { Text(config.timezone, style = MaterialTheme.typography.labelMedium) }
            if (screen.scope == ScheduleScope.TEAM) item { OutlinedButton(onClick = { peopleOpen = true }, enabled = !busy, modifier = Modifier.fillMaxWidth().testTag("schedule-person")) { Text(screen.monthData?.personName ?: stringResource(R.string.schedule_choose_person)) } }
            if (screen.personId == null && config.canReadTeam) item { Notice(stringResource(R.string.schedule_selection_missing)) }
            screen.personId?.let { person -> item { OutlinedButton(onClick = {
                val month = YearMonth.parse(screen.month)
                model.planningController.open(person, month.atDay(1).toString(), month.atEndOfMonth().toString())
            }, enabled = !busy, modifier = Modifier.fillMaxWidth().testTag("schedule-planning")) { Text(inlineText(R.string.inline_personal_plan_forecast_published_history_423801f7)) } } }
        }
        screen.monthData?.let { month ->
            item { Text(month.personName, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold) }
            item { Text(stringResource(R.string.schedule_calendar_version, month.calendarVersion), style = MaterialTheme.typography.bodySmall) }
            item { ScheduleMonthGrid(screen, busy, controller::selectDate) }
            item { Text(screen.selectedDate, style = MaterialTheme.typography.titleMedium) }
            item { ScheduleDayDetails(screen.selectedDay, if (screen.personId == ownPersonId) ({ source -> model.holidayController.openSource(source, screen.personId) }) else null) }
            screen.selectedDay?.takeIf { it.scheduleSource != null || it.dayControl != null }?.let { day ->
                item {OutlinedButton(onClick={screen.personId?.let { model.rosterController.openHistory(it,day.businessDate) }},enabled=!busy,modifier=Modifier.fillMaxWidth().testTag("schedule-history")){Text(inlineText(R.string.inline_saved_history_for_this_date_3181fcf1))}}
            }
            screen.selectedDay?.takeIf { it.status != "outside_scope" }?.let { day ->
                if(day.scheduleSource != null || day.dayControl != null)item {OutlinedButton(onClick={screen.personId?.let { model.rosterController.openDay(it,day.businessDate) }},enabled=!busy,modifier=Modifier.fillMaxWidth().testTag("schedule-roster")){Text(inlineText(R.string.inline_schedule_source_history_07e91f26))}}
                day.snapshotId?.let { id -> item {TextButton(onClick={screen.personId?.let { model.rosterController.openSnapshot(it,day.businessDate,id) }},enabled=!busy,modifier=Modifier.testTag("schedule-saved-snapshot")){Text(inlineText(R.string.inline_open_saved_simulation_f8c5252a))}} }
            }
            if (screen.selectedDay?.status == "scheduled") item { Button(onClick = controller::openSimulation, enabled = !busy, modifier = Modifier.fillMaxWidth().testTag("schedule-simulate")) { Text(stringResource(R.string.schedule_simulate)) } }
        }
    }
    if (peopleOpen && screen.configuration?.canReadTeam == true) {
        var search by remember(screen.month) { mutableStateOf(screen.search) }
        AlertDialog(onDismissRequest = { peopleOpen = false }, title = { Text(stringResource(R.string.schedule_choose_person)) }, text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                SearchField(search, { search = it }) { controller.searchPeople(search.trim()) }
                if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())
                Column(Modifier.heightIn(max = 340.dp).verticalScroll(rememberScrollState())) {
                    screen.people.items.forEach { person -> TextButton(onClick = { peopleOpen = false; controller.selectPerson(person.id) }, enabled = !busy, modifier = Modifier.fillMaxWidth()) { Text("${person.name} · ${person.personCode}") } }
                    if (screen.people.items.isEmpty() && !busy) Text(stringResource(R.string.no_people))
                    if (screen.people.items.size < screen.people.total) TextButton(onClick = { controller.searchPeople(screen.search, more = true) }, enabled = !busy) { Text(stringResource(R.string.load_more)) }
                }
            }
        }, confirmButton = { TextButton(onClick = { peopleOpen = false }) { Text(stringResource(R.string.close)) } })
    }
}

@Composable private fun ScheduleMonthGrid(screen: ScheduleViewState, busy: Boolean, select: (String) -> Unit) {
    val month = YearMonth.parse(screen.month)
    val locale = LocalConfiguration.current.locales[0]
    val offset = month.atDay(1).dayOfWeek.value - 1
    val cells = (List<Int?>(offset) { null } + (1..month.lengthOfMonth()).toList()).let { it + List((7 - it.size % 7) % 7) { null } }
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(Modifier.fillMaxWidth()) { DayOfWeek.entries.forEach { day -> Box(Modifier.weight(1f), contentAlignment = Alignment.Center) { Text(day.getDisplayName(TextStyle.SHORT, locale), style = MaterialTheme.typography.labelSmall) } } }
        cells.chunked(7).forEach { week -> Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(3.dp)) {
            week.forEach { day ->
                if (day == null) Spacer(Modifier.weight(1f).height(52.dp))
                else {
                    val date = month.atDay(day).toString()
                    val row = screen.monthData?.days?.find { it.businessDate == date }
                    val description = stringResource(R.string.schedule_calendar_day, date, scheduleStatus(row?.status))
                    FilledTonalButton(onClick = { select(date) }, enabled = !busy, contentPadding = PaddingValues(0.dp),
                        colors = if (date == screen.selectedDate) ButtonDefaults.filledTonalButtonColors(containerColor = MaterialTheme.colorScheme.primary, contentColor = MaterialTheme.colorScheme.onPrimary) else ButtonDefaults.filledTonalButtonColors(),
                        modifier = Modifier.weight(1f).height(52.dp).testTag("schedule-date-$date").semantics { contentDescription = description }) {
                        Column(horizontalAlignment = Alignment.CenterHorizontally) { Text("$day"); Text(when (row?.status) { "scheduled" -> "•"; "conflict" -> "!"; "outside_scope" -> "—"; else -> "·" }, style = MaterialTheme.typography.labelSmall) }
                    }
                }
            }
        } }
    }
}

@Composable internal fun scheduleStatus(status: String?) = stringResource(when (status) { "scheduled" -> R.string.schedule_status_scheduled; "unassigned" -> R.string.schedule_unassigned; "conflict" -> R.string.schedule_conflict; "outside_scope" -> R.string.schedule_outside_scope; else -> R.string.schedule_unknown })
@Composable internal fun scheduleDayType(type: String) = stringResource(when (type) { "work" -> R.string.schedule_work; "rest" -> R.string.schedule_rest; "non_work" -> R.string.schedule_non_work; else -> R.string.schedule_unknown })
@Composable private fun ScheduleDayDetails(day: ScheduleMonthDay?, onHoliday: ((com.workpasshub.android.data.holiday.HolidaySource) -> Unit)? = null) {
    if (day?.status != "outside_scope") com.workpasshub.android.ui.roster.RosterSummary(day?.scheduleSource,day?.dayControl)
    if (day != null && day.status !in listOf("outside_scope", "conflict")) ScheduleCalendarLabel(day.calendar, onHoliday)
    if (day?.status != "scheduled") { Notice(scheduleStatus(day?.status)); return }
    Card(Modifier.fillMaxWidth().testTag("schedule-day-details")) { Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (day.shiftName != null && day.shiftRevision != null) Text(stringResource(R.string.schedule_rule_version, day.shiftName, day.shiftRevision), fontWeight = FontWeight.SemiBold)
        day.assignmentVersion?.let { Text(stringResource(R.string.schedule_assignment_version, it), style = MaterialTheme.typography.bodySmall) }
        day.rule?.let { rule ->
            Text(scheduleDayType(rule.dayType), style = MaterialTheme.typography.titleSmall)
            if (rule.startMinute != null && rule.endMinute != null) { Text(stringResource(R.string.schedule_planned_interval)); Text("${scheduleMoment(day.businessDate, rule.startMinute)} → ${scheduleMoment(day.businessDate, rule.endMinute)}") }
            Text(stringResource(R.string.schedule_breaks), fontWeight = FontWeight.Medium)
            if (rule.breaks.isEmpty()) Text(stringResource(R.string.schedule_no_breaks), style = MaterialTheme.typography.bodySmall)
            rule.breaks.forEach { Text("${scheduleMoment(day.businessDate, it.startMinute)} → ${scheduleMoment(day.businessDate, it.endMinute)}", style = MaterialTheme.typography.bodySmall) }
        }
    } }
}
@Composable internal fun ScheduleCalendarLabel(calendar: ScheduleCalendarDay, onHoliday: ((com.workpasshub.android.data.holiday.HolidaySource) -> Unit)? = null) {
    calendar.personalCalendarDay?.let { day ->
        Text("${day.date} · ${com.workpasshub.android.ui.holiday.holidayLabel(day.classification)}", style = MaterialTheme.typography.bodySmall)
        day.reasonCodes.distinct().forEach { Text(com.workpasshub.android.ui.holiday.holidayLabel(it), style = MaterialTheme.typography.bodySmall) }
        com.workpasshub.android.ui.holiday.HolidaySources(day.sources, onHoliday)
        return
    }
    if (calendar.holiday) Text("${calendar.date} · ${stringResource(R.string.schedule_holiday)}${calendar.holidayName?.let { " · $it" } ?: ""}", style = MaterialTheme.typography.bodySmall)
    if (calendar.workingOverride) Text(stringResource(R.string.schedule_working_override), style = MaterialTheme.typography.bodySmall)
    calendar.holidaySource?.let { com.workpasshub.android.ui.holiday.HolidaySources(it, onHoliday) }
}
