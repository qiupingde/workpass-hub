package com.workpasshub.android.ui

import com.workpasshub.android.i18n.inlineText
import com.workpasshub.android.i18n.configuredText

import android.app.DatePickerDialog
import android.app.TimePickerDialog
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.workpasshub.android.R
import com.workpasshub.android.data.LeaveCalculationDefinition
import java.time.LocalDate
import kotlinx.coroutines.delay

internal fun leaveHalfLabelResource(calculation: LeaveCalculationDefinition?, half: String): Int =
    if (calculation?.mode == "roster") {
        if (half == "am") R.string.leave_half_roster_first else R.string.leave_half_roster_second
    } else {
        if (half == "am") R.string.leave_half_am else R.string.leave_half_pm
    }

@OptIn(ExperimentalMaterial3Api::class)
@Composable internal fun LeaveEditor(state: WorkPassState, model: WorkPassViewModel) {
    val draft = state.leaveDraft ?: return
    val context = LocalContext.current
    val config = state.leaveConfiguration
    val managed = config?.managed == true
    val policies = config?.selectablePolicies(state.leaveCapabilities).orEmpty()
    val policy = policies.find { it.id == draft.policyId }
    var choicesOpen by remember { mutableStateOf(false) }
    val previewCurrent = state.leavePreviewFor == draft && state.leavePreview != null
    val previewValid = previewCurrent && state.leavePreview?.canSubmit == true
    var acknowledged by remember(draft, state.leavePreview) { mutableStateOf(false) }
    val warning = previewCurrent && state.leavePreview?.employmentEndConflict == true
    LaunchedEffect(config?.managed, draft) {
        if (config != null && !managed) { delay(300); model.previewLegacyEmployment() }
    }
    BackHandler(enabled = !state.busy, onBack = model::closeLeave)
    Scaffold(topBar = { TopAppBar(title = { Text(stringResource(R.string.leave_new)) }, navigationIcon = { IconButton(onClick = model::closeLeave, enabled = !state.busy) { Icon(Icons.AutoMirrored.Filled.ArrowBack, stringResource(R.string.back)) } }) }) { padding ->
        Column(Modifier.padding(padding).fillMaxSize().imePadding().verticalScroll(rememberScrollState()).padding(20.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            if (state.busy) LinearProgressIndicator(Modifier.fillMaxWidth())
            if (config == null) Notice(inlineText(R.string.inline_leave_configuration_is_unavailable_go_back_74b285fa))
            else Notice(stringResource(if (managed) R.string.leave_preview_required else R.string.leave_policy_unconfigured))
            if (!policy?.availability?.reasons.isNullOrEmpty()) Notice(stringResource(R.string.leave_eligibility_as_of))
            OutlinedButton(onClick = { choicesOpen = true }, enabled = !state.busy && config != null, modifier = Modifier.fillMaxWidth().testTag("leave-policy")) {
                Text(if (managed) "${stringResource(R.string.leave_policy)} · ${policy?.definition?.let { configuredText(it.name, it.nameTranslations) } ?: stringResource(R.string.leave_policy_choose)}" else "${stringResource(R.string.leave_type)} · ${leaveTypeLabel(draft.leaveType)}")
            }
            if (managed && config?.hasUnsupportedPolicies == true && state.leaveCapabilities?.rosterSubmit != true) Text(stringResource(R.string.leave_format_unsupported), style = MaterialTheme.typography.bodySmall)
            if (managed && policy != null) {
                if (policy.definition.funding == null && policy.definition.calculation?.mode != "roster") Text(stringResource(R.string.leave_day_conversion, policy.definition.dailyMinutes), style = MaterialTheme.typography.bodySmall)
                else if (policy.definition.funding != null) Text(inlineText(R.string.inline_leave_coverage_and_leave_credit_are_shown_03f94edd), style = MaterialTheme.typography.bodySmall)
                Text(stringResource(R.string.leave_unit), style = MaterialTheme.typography.labelLarge)
                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    policy.definition.allowedUnits.filter { policy.definition.calculation?.mode != "roster" || it == "day" || (it == "half_day" && policy.definition.calculation.halfDay == "paid_minutes") }.forEach { unit -> FilterChip(draft.unit == unit, {
                        model.updateLeave(draft.copy(unit = unit, endOn = if (unit == "day") draft.endOn else draft.startOn))
                    }, enabled = !state.busy, label = { Text(leaveUnitLabel(unit)) }, modifier = Modifier.testTag("leave-unit-$unit")) }
                }
            }
            for (start in if (draft.unit == "day") listOf(true, false) else listOf(true)) OutlinedButton(onClick = {
                val date = LocalDate.parse(if (start) draft.startOn else draft.endOn)
                DatePickerDialog(context, { _, year, month, day ->
                    val value = LocalDate.of(year, month + 1, day).toString()
                    model.updateLeave(if (start) draft.copy(startOn = value, endOn = if (draft.unit != "day" || value > draft.endOn) value else draft.endOn) else draft.copy(endOn = value))
                }, date.year, date.monthValue - 1, date.dayOfMonth).show()
            }, enabled = !state.busy, modifier = Modifier.fillMaxWidth().testTag(if (start) "leave-start" else "leave-end")) { Text("${stringResource(if (start) R.string.leave_start else R.string.leave_end)} · ${leaveDate(if (start) draft.startOn else draft.endOn)}") }
            if (draft.unit == "half_day") Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                listOf("am", "pm").forEach { half -> FilterChip(draft.halfDay == half, { model.updateLeave(draft.copy(halfDay = half)) }, enabled = !state.busy, label = { Text(stringResource(leaveHalfLabelResource(policy?.definition?.calculation, half))) }, modifier = Modifier.testTag("leave-half-$half")) }
            }
            if (draft.unit == "hours") Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                listOf(true, false).forEach { start -> OutlinedButton(onClick = {
                    val value = if (start) draft.startTime else draft.endTime
                    TimePickerDialog(context, { _, hour, minute ->
                        val chosen = minuteClock(hour * 60 + minute)
                        model.updateLeave(if (start) draft.copy(startTime = chosen) else draft.copy(endTime = chosen))
                    }, if (value == "24:00") 0 else value.take(2).toInt(), value.takeLast(2).toInt(), true).show()
                }, enabled = !state.busy, modifier = Modifier.weight(1f).testTag(if (start) "leave-hour-start" else "leave-hour-end")) {
                    Text("${stringResource(if (start) R.string.leave_hour_start else R.string.leave_hour_end)}\n${if (start) draft.startTime else draft.endTime}")
                } }
            }
            if (draft.unit == "hours") TextButton(onClick = { model.updateLeave(draft.copy(endTime = "24:00")) }, enabled = !state.busy, modifier = Modifier.testTag("leave-end-midnight")) { Text(stringResource(R.string.end_midnight)) }
            OutlinedTextField(draft.reason, { model.updateLeave(draft.copy(reason = it.take(1000))) }, label = { Text(stringResource(R.string.leave_reason)) }, minLines = 3, enabled = !state.busy, modifier = Modifier.fillMaxWidth())
            if (managed) {
                OutlinedButton(onClick = model::previewLeave, enabled = !state.busy && policy != null, modifier = Modifier.fillMaxWidth().testTag("leave-preview")) { Text(stringResource(R.string.leave_preview_action)) }
                state.leavePreview?.let { LeavePreviewCard(it, config!!.calendar.timezone, state.leaveCapabilities, policy?.definition?.calculation?.mode, draft.policyId) { source -> model.holidayController.openSource(source, state.boot?.membership?.personId) } }
            }
            if (!managed && state.leavePreviewFor == draft && state.leavePreview?.employmentEndConflict == true)
                Text(stringResource(R.string.leave_employment_end_warning), modifier = Modifier.testTag("leave-employment-warning"))
            if (!managed && state.legacyEmploymentPreviewUnavailable) {
                Text(stringResource(R.string.leave_employment_warning_unavailable))
                OutlinedButton(onClick = model::previewLegacyEmployment, enabled = !state.busy) { Text(stringResource(R.string.leave_employment_warning_retry)) }
            }
            if (warning) Row(verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                Checkbox(checked = acknowledged, onCheckedChange = { acknowledged = it }, modifier = Modifier.testTag("leave-employment-ack"))
                Text(stringResource(R.string.leave_employment_warning_acknowledge))
            }
            Button(onClick = { model.submitLeave(acknowledged) }, enabled = !state.busy && config != null && draft.reason.isNotBlank() && previewCurrent && (!managed || previewValid) && (!warning || acknowledged) && !state.legacyEmploymentPreviewUnavailable, modifier = Modifier.fillMaxWidth().height(52.dp).testTag("leave-submit")) { Text(stringResource(R.string.leave_send)) }
        }
    }
    if (choicesOpen) SelectionDialog(
        stringResource(if (managed) R.string.leave_policy else R.string.leave_type),
        if (managed) policies.map { it.id to configuredText(it.definition.name, it.definition.nameTranslations) } else listOf("annual", "sick", "unpaid", "other").map { it to leaveTypeLabel(it) },
        { choicesOpen = false },
        { if (managed) model.selectLeavePolicy(it) else model.updateLeave(draft.copy(leaveType = it)); choicesOpen = false },
    )
}
