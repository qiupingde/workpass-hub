package com.workpasshub.android.ui

import android.app.DatePickerDialog
import android.app.TimePickerDialog
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.workpasshub.android.R
import com.workpasshub.android.data.*
import java.time.LocalDate
import java.time.ZoneId
import java.time.temporal.ChronoUnit

@Composable internal fun ScheduleSimulation(screen: ScheduleViewState, busy: Boolean, controller: ScheduleController) {
    val draft = screen.draft ?: return
    val limit = minOf(16, screen.configuration?.limits?.maxObservedIntervals ?: 16)
    val rule = screen.selectedDay?.rule
    fun updateIntervals(breaks: Boolean, intervals: List<ScheduleInterval>) = controller.updateDraft(if (breaks) draft.copy(actualBreaks = intervals) else draft.copy(observed = intervals))
    LazyColumn(Modifier.fillMaxSize().imePadding().testTag("schedule-simulation-list"), contentPadding = PaddingValues(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item { Notice(stringResource(R.string.schedule_simulation_notice)) }
        item { Text("${screen.monthData?.personName.orEmpty()} · ${draft.businessDate}", style = MaterialTheme.typography.titleMedium); Text(screen.configuration?.timezone.orEmpty(), style = MaterialTheme.typography.bodySmall) }
        item { Notice(stringResource(R.string.schedule_clock_notice)) }
        item { Text(stringResource(R.string.schedule_observed), fontWeight = FontWeight.SemiBold) }
        if (draft.observed.isEmpty() && rule?.startMinute != null && rule.endMinute != null) item {
            OutlinedButton(onClick = { updateIntervals(false, listOf(ScheduleInterval(rule.startMinute, rule.endMinute))) }, enabled = !busy, modifier = Modifier.testTag("schedule-use-plan")) { Text(stringResource(R.string.schedule_use_plan)) }
        }
        itemsIndexed(draft.observed) { index, interval -> ScheduleIntervalEditor(draft.businessDate, interval, busy, "observed-$index", { value -> updateIntervals(false, draft.observed.mapIndexed { i, row -> if (i == index) value else row }) }, { updateIntervals(false, draft.observed.filterIndexed { i, _ -> i != index }) }) }
        item { TextButton(onClick = { updateIntervals(false, draft.observed + ScheduleInterval(540, 600)) }, enabled = !busy && draft.observed.size < limit, modifier = Modifier.testTag("schedule-add-observed")) { Text(stringResource(R.string.schedule_add_interval)) } }
        item { Text(stringResource(R.string.schedule_actual_breaks), fontWeight = FontWeight.SemiBold) }
        itemsIndexed(draft.actualBreaks) { index, interval -> ScheduleIntervalEditor(draft.businessDate, interval, busy, "break-$index", { value -> updateIntervals(true, draft.actualBreaks.mapIndexed { i, row -> if (i == index) value else row }) }, { updateIntervals(true, draft.actualBreaks.filterIndexed { i, _ -> i != index }) }) }
        item { TextButton(onClick = { updateIntervals(true, draft.actualBreaks + ScheduleInterval(720, 750)) }, enabled = !busy && draft.actualBreaks.size < limit, modifier = Modifier.testTag("schedule-add-break")) { Text(stringResource(R.string.schedule_add_interval)) } }
        item { Row { Checkbox(draft.earlyOvertimeConfirmed, { controller.updateDraft(draft.copy(earlyOvertimeConfirmed = it)) }, enabled = !busy, modifier = Modifier.testTag("schedule-confirm-early")); Text(stringResource(R.string.schedule_early_confirm), Modifier.padding(top = 12.dp)) } }
        item { Row { Checkbox(draft.lateOvertimeConfirmed, { controller.updateDraft(draft.copy(lateOvertimeConfirmed = it)) }, enabled = !busy, modifier = Modifier.testTag("schedule-confirm-late")); Text(stringResource(R.string.schedule_late_confirm), Modifier.padding(top = 12.dp)) } }
        draft.validationError(limit)?.let { error -> item { Notice(scheduleInputError(error)) } }
        item { Button(onClick = controller::calculate, enabled = !busy && draft.validationError(limit) == null, modifier = Modifier.fillMaxWidth().testTag("schedule-calculate")) { Text(stringResource(R.string.schedule_calculate)) } }
        screen.preview?.let { preview -> item { SchedulePreviewCard(preview) } }
    }
}

@Composable private fun ScheduleIntervalEditor(date: String, interval: ScheduleInterval, busy: Boolean, tag: String, update: (ScheduleInterval) -> Unit, remove: () -> Unit) {
    val context = LocalContext.current
    fun pick(end: Boolean) {
        val base = LocalDate.parse(date)
        val value = if (end) interval.endMinute else interval.startMinute
        val selected = base.plusDays((value / 1440).toLong())
        DatePickerDialog(context, { _, year, month, day ->
            val chosen = LocalDate.of(year, month + 1, day)
            val offset = ChronoUnit.DAYS.between(base, chosen).toInt() * 1440
            if (end && offset == 2880) update(interval.copy(endMinute = 2880))
            else TimePickerDialog(context, { _, hour, minute ->
                val result = offset + hour * 60 + minute
                update(if (end) interval.copy(endMinute = result) else interval.copy(startMinute = result))
            }, value % 1440 / 60, value % 60, true).show()
        }, selected.year, selected.monthValue - 1, selected.dayOfMonth).apply {
            datePicker.minDate = base.atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli()
            datePicker.maxDate = base.plusDays(if (end) 2 else 1).atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli()
        }.show()
    }
    Card(Modifier.fillMaxWidth()) { Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        OutlinedButton(onClick = { pick(false) }, enabled = !busy, modifier = Modifier.fillMaxWidth().testTag("schedule-$tag-start")) { Text(stringResource(R.string.schedule_start, scheduleMoment(date, interval.startMinute))) }
        OutlinedButton(onClick = { pick(true) }, enabled = !busy, modifier = Modifier.fillMaxWidth().testTag("schedule-$tag-end")) { Text(stringResource(R.string.schedule_end, scheduleMoment(date, interval.endMinute))) }
        TextButton(onClick = remove, enabled = !busy, modifier = Modifier.testTag("schedule-$tag-remove")) { Text(stringResource(R.string.schedule_remove_interval)) }
    } }
}

@Composable internal fun scheduleInputError(code: String) = stringResource(when (code) { "schedule_interval_limit" -> R.string.schedule_interval_limit; "schedule_invalid_interval" -> R.string.schedule_invalid_interval; else -> R.string.schedule_invalid_input })
