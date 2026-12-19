package com.workpasshub.android.ui

import com.workpasshub.android.i18n.inlineText

import android.app.DatePickerDialog
import android.app.TimePickerDialog
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.workpasshub.android.R
import java.time.LocalDate

@OptIn(ExperimentalMaterial3Api::class)
@Composable internal fun TimeEditor(state: WorkPassState, model: WorkPassViewModel) {
    val draft = state.timeDraft ?: return
    val context = LocalContext.current
    var peoplePicker by remember { mutableStateOf(false) }
    var sitePicker by remember { mutableStateOf(false) }
    var personSearch by remember { mutableStateOf("") }
    val person = state.peoplePage.items.find { it.id == draft.personId }
    val sites = if (person != null && person.assignedSiteIds.isNotEmpty()) state.sitePage.items.filter { it.id in person.assignedSiteIds } else state.sitePage.items
    BackHandler(enabled = !state.busy, onBack = model::closeDraft)
    Scaffold(topBar = { TopAppBar(title = { Text(stringResource(if (draft.id == null) R.string.new_timesheet else R.string.edit_timesheet)) }, navigationIcon = { IconButton(onClick = model::closeDraft, enabled = !state.busy) { Icon(Icons.AutoMirrored.Filled.ArrowBack, stringResource(R.string.back)) } }) }) { padding ->
        Column(Modifier.padding(padding).fillMaxSize().imePadding().verticalScroll(rememberScrollState()).padding(20.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            if (state.loading || state.busy) LinearProgressIndicator(Modifier.fillMaxWidth())
            OutlinedButton(onClick = {
                val date = LocalDate.parse(draft.date)
                DatePickerDialog(context, { _, year, month, day -> model.changeDraftDate(LocalDate.of(year, month + 1, day).toString()) }, date.year, date.monthValue - 1, date.dayOfMonth).show()
            }, enabled = !state.busy && draft.id == null, modifier = Modifier.fillMaxWidth()) { Text("${stringResource(R.string.date)} · ${draft.date}") }
            OutlinedButton(onClick = { peoplePicker = true }, enabled = !state.busy && draft.id == null, modifier = Modifier.fillMaxWidth()) { Text(person?.let { "${it.fullName} · ${it.personnelCode}" } ?: draft.personId.ifBlank { stringResource(R.string.choose_worker) }) }
            OutlinedButton(onClick = { sitePicker = true }, enabled = !state.busy && draft.id == null, modifier = Modifier.fillMaxWidth()) { Text(state.sitePage.items.find { it.id == draft.siteId }?.name ?: draft.siteId.ifBlank { stringResource(R.string.choose_site) }) }
            if (state.sitePage.items.isEmpty() && !state.loading) Notice(stringResource(R.string.no_sites))
            Notice(stringResource(R.string.time_editor_hint))
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                fun showTime(start: Boolean) {
                    val current = (if (start) draft.startTime else draft.endTime).ifBlank { if (start) "08:00" else "17:00" }
                    TimePickerDialog(context, { _, hour, minute ->
                        val value = String.format(java.util.Locale.ROOT, "%02d:%02d", hour, minute)
                        model.updateDraft(if (start) draft.copy(startTime = value, endTime = draft.endTime.ifBlank { "17:00" }) else draft.copy(endTime = value, startTime = draft.startTime.ifBlank { "08:00" }))
                    }, current.take(2).toInt().coerceAtMost(23), current.takeLast(2).toInt(), true).show()
                }
                OutlinedButton(onClick = { showTime(true) }, enabled = !state.busy, modifier = Modifier.weight(1f)) { Text("${stringResource(R.string.start_time)} ${draft.startTime}") }
                OutlinedButton(onClick = { showTime(false) }, enabled = !state.busy, modifier = Modifier.weight(1f)) { Text("${stringResource(R.string.end_time)} ${draft.endTime}") }
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                TextButton(onClick = { model.updateDraft(if (draft.startTime.isBlank()) draft.copy(startTime = "08:00", endTime = "17:00", breakMinutes = "60") else draft.copy(startTime = "", endTime = "", breakMinutes = "0")) }, enabled = !state.busy) { Text(stringResource(if (draft.startTime.isBlank()) R.string.use_time_interval else R.string.day_total_only)) }
                if (draft.startTime.isNotBlank()) TextButton(onClick = { model.updateDraft(draft.copy(endTime = "24:00")) }, enabled = !state.busy) { Text(stringResource(R.string.end_midnight)) }
            }
            NumberField(draft.breakMinutes, { model.updateDraft(draft.copy(breakMinutes = it)) }, R.string.break_minutes, !state.busy && draft.startTime.isNotBlank())
            NumberField(draft.normalMinutes, { model.updateDraft(draft.copy(normalMinutes = it)) }, R.string.normal_minutes, !state.busy)
            NumberField(draft.otMinutes, { model.updateDraft(draft.copy(otMinutes = it)) }, R.string.overtime_minutes, !state.busy)
            OutlinedTextField(draft.remark, { model.updateDraft(draft.copy(remark = it.take(4000))) }, label = { Text(stringResource(R.string.remark)) }, minLines = 2, enabled = !state.busy, modifier = Modifier.fillMaxWidth())
            OutlinedButton(onClick=model::checkTimeLimits,enabled=!state.busy&&!state.loading,modifier=Modifier.fillMaxWidth().testTag("time-check-limits")){Text(inlineText(R.string.inline_check_cumulative_limits_7eebf546))}
            Button(onClick = model::saveTime, enabled = !state.busy && !state.loading, modifier = Modifier.fillMaxWidth().height(52.dp)) { Text(stringResource(R.string.save_draft)) }
        }
    }
    if (peoplePicker) AlertDialog(onDismissRequest = { peoplePicker = false }, title = { Text(stringResource(R.string.choose_worker)) }, text = {
        Column {
            SearchField(personSearch, { personSearch = it }) { model.searchDraftPeople(personSearch.trim()) }
            Column(Modifier.heightIn(max = 320.dp).verticalScroll(rememberScrollState())) {
                state.peoplePage.items.forEach { person -> TextButton(onClick = { model.updateDraft(draft.copy(personId = person.id, siteId = "")); peoplePicker = false }, modifier = Modifier.fillMaxWidth()) { Text("${person.fullName}\n${person.personnelCode}", modifier = Modifier.fillMaxWidth()) } }
                if (state.peoplePage.items.size < state.peoplePage.total) TextButton(onClick = { model.loadMoreDraftPeople(personSearch.trim()) }, enabled = !state.loading) { Text(stringResource(R.string.load_more)) }
            }
        }
    }, confirmButton = { TextButton(onClick = { peoplePicker = false }) { Text(stringResource(R.string.cancel)) } })
    if (sitePicker) SelectionDialog(stringResource(R.string.choose_site), sites.map { it.id to it.name }, { sitePicker = false }, { model.updateDraft(draft.copy(siteId = it)); sitePicker = false }, more = if (state.sitePage.items.size < state.sitePage.total) ({ model.loadMoreSites(); Unit }) else null)
}

@Composable private fun NumberField(value: String, change: (String) -> Unit, label: Int, enabled: Boolean) {
    OutlinedTextField(value, { change(it.filter(Char::isDigit).take(4)) }, label = { Text(stringResource(label)) }, enabled = enabled, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), modifier = Modifier.fillMaxWidth())
}
