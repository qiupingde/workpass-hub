package com.workpasshub.android.ui.workquantity

import com.workpasshub.android.R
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.workpasshub.android.data.*
import com.workpasshub.android.data.attendance.*
import com.workpasshub.android.data.workquantity.*
import com.workpasshub.android.ui.*
import kotlinx.serialization.json.*

@Composable fun WorkQuantityScreen(model: WorkPassViewModel) {
    val c = model.quantityController
    val s = c.state.collectAsStateWithLifecycle().value ?: return
    BackHandler(onBack = c::back)
    s.error?.let { AlertDialog(onDismissRequest = c::dismissError, title = { Text(inlineText(R.string.inline_unable_to_read_record_bcd1b688)) }, text = { Text(quantityLabel(it)) }, confirmButton = { TextButton(onClick = c::dismissError) { Text(inlineText(R.string.inline_ok_3215dae8)) } }) }
    Surface(Modifier.fillMaxSize()) { Column(Modifier.safeDrawingPadding()) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            TextButton(onClick = c::back, modifier = Modifier.testTag("quantity-back")) { Text(inlineText(R.string.inline_back_5db5cac5)) }
            TextButton(onClick = c::refresh, enabled = !s.loading, modifier = Modifier.testTag("quantity-refresh")) { Text(inlineText(R.string.inline_refresh_cba212b1)) }
        }
        Column(Modifier.padding(horizontal = 20.dp)) { Text(inlineText(R.string.inline_work_quantities_and_allowances_54eb7936), style = MaterialTheme.typography.headlineSmall); Text(s.companyName) }
        if (s.loading) LinearProgressIndicator(Modifier.fillMaxWidth().testTag("quantity-loading"))
        if (s.unavailable || s.unsupported) Notice(quantityLabel(if (s.unsupported) "unsupported" else "unavailable"))
        when (s.view) {
            QuantityView.LIST -> QuantityList(s, c)
            QuantityView.STATEMENT -> QuantityDetail(s, c)
            QuantityView.SOURCES -> QuantitySourceList(s, c)
            QuantityView.TIMESHEET -> QuantityTimesheet(s)
            QuantityView.CALCULATION -> QuantityCalculation(s)
        }
    } }
}

@Composable private fun QuantityList(s: WorkQuantityState, c: WorkQuantityController) {
    val config = s.configuration ?: return
    LazyColumn(Modifier.testTag("quantity-list"), contentPadding = PaddingValues(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item { Notice(inlineText(R.string.inline_these_are_quantity_records_not_a_payslip_o_71c14ae5)); Text(quantityLabel(config.status), Modifier.testTag("quantity-config-status")); Text(config.timezone)
            if ("public_holiday_entitlement_credit" in config.unsupported) Text(inlineText(R.string.inline_independent_public_holiday_entitlement_cre_3a9a90ca))
        }
        if (config.canReadTeam) item { Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            FilterChip(selected = s.scope == "mine", onClick = { c.list(scope = "mine") }, enabled = !s.loading && config.personId != null, label = { Text(inlineText(R.string.inline_mine_298b384d)) }, modifier = Modifier.testTag("quantity-scope-mine"))
            FilterChip(selected = s.scope == "team", onClick = { c.list(scope = "team") }, enabled = !s.loading, label = { Text(inlineText(R.string.inline_authorized_team_8becf330)) }, modifier = Modifier.testTag("quantity-scope-team"))
        } }
        item { Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf("", "confirmed", "cancelled", "superseded").forEach { value ->
                FilterChip(selected = s.status == value, onClick = { c.list(status = value) }, enabled = !s.loading, label = { Text(if (value.isEmpty()) inlineText(R.string.inline_all_visible_history_20fef540) else quantityLabel(value)) }, modifier = Modifier.testTag("quantity-status-${value.ifEmpty { "all" }}"))
            }
        } }
        if (s.scope == "mine" && config.personId == null) item { Notice(inlineText(R.string.inline_no_employee_profile_is_linked_to_this_acco_c76f3b29)) }
        else if (s.records.items.isEmpty() && !s.loading) item { WorkspaceEmptyCard(inlineText(R.string.inline_no_visible_quantity_statements_in_this_sco_5bc755fa)) }
        items(s.records.items, key = { it.id }) { row -> Card(Modifier.fillMaxWidth()) { Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(row.personName, style = MaterialTheme.typography.titleMedium); Text("${row.startOn} → ${row.endOn}"); Text(quantityLabel(row.status)); Text(row.id, style = MaterialTheme.typography.bodySmall)
            Text(inlineText(R.string.inline_current_source_is_checked_when_you_open_th_41d5f245))
            row.confirmedAt?.takeIf { it > 0 }?.let { Text(inlineText(R.string.inline_confirmed_2c6be5c2) + attendanceTime(it, config.timezone)) }
            if (row.canOpen) TextButton(onClick = { c.openSummary(row) }, enabled = !s.loading, modifier = Modifier.testTag("quantity-open-${row.id}")) { Text(inlineText(R.string.inline_open_exact_statement_b30f74e1)) }
        } } }
        item { QuantityPager(s.records, s.loading, "quantity-list", { c.list(it) }) }
    }
}

@Composable private fun QuantityDetail(s: WorkQuantityState, c: WorkQuantityController) {
    val record = s.statement ?: return
    val value = record.preview
    LazyColumn(Modifier.testTag("quantity-detail"), contentPadding = PaddingValues(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item { Text(record.personName, style = MaterialTheme.typography.titleMedium); Text("${record.startOn} → ${record.endOn} · ${value.timezone}"); Text(record.id, style = MaterialTheme.typography.bodySmall); Text(quantityLabel(record.status), Modifier.testTag("quantity-state"), fontWeight = FontWeight.Bold) }
        item { Notice(if (record.sourceCurrent) inlineText(R.string.inline_saved_quantity_result_current_sources_stil_67d6d784) else inlineText(R.string.inline_saved_quantity_result_current_sources_have_6da849c4)); Text(quantityLabel(value.status), Modifier.testTag("quantity-calculation-state")) }
        item { Notice(inlineText(R.string.inline_actual_approved_timesheets_are_unchanged_q_67be2f27)) }
        item { Text(inlineText(R.string.inline_created_by_aae51afa) + record.createdByName); record.confirmedByName?.let { Text(inlineText(R.string.inline_confirmed_by_e19615f7) + it) }; record.confirmedAt?.takeIf { it > 0 }?.let { Text(attendanceTime(it, value.timezone)) } }
        // No management reason or canConfirm/canCancel/canReplace action is rendered in this read-only module.
        record.replacesId?.let { id -> item { TextButton(onClick = { c.related(id) }, enabled = !s.loading, modifier = Modifier.testTag("quantity-previous")) { Text(inlineText(R.string.inline_read_previous_confirmed_version_e3a8b27f)) } } }
        record.replacedById?.let { id -> item { TextButton(onClick = { c.related(id) }, enabled = !s.loading, modifier = Modifier.testTag("quantity-replacement")) { Text(inlineText(R.string.inline_read_replacement_version_6e8fd0e8)) } } }
        if (record.canReadCompleteSources) item { OutlinedButton(onClick = { c.sources() }, enabled = !s.loading, modifier = Modifier.testTag("quantity-sources")) { Text(inlineText(R.string.inline_exact_source_records_53843410)) } }
        if (value.blockers.isNotEmpty() || value.warnings.isNotEmpty()) item { Text(inlineText(R.string.inline_attention_and_unknown_inputs_8df276d3), style = MaterialTheme.typography.titleMedium) }
        items(value.blockers + value.warnings) { issue -> Notice((issue.date?.let { "$it · " } ?: "") + quantityLabel(issue.code)) }
        if (value.policyReferences.isEmpty()) item { Notice(inlineText(R.string.inline_this_saved_record_has_no_policy_metadata_c_84d94bcb)) }
        items(value.policyReferences, key = { "policy:" + it.id }) { policy -> QuantityPolicy(policy) }
        if (record.canReadCompleteSources) {
            item { Text(inlineText(R.string.inline_approved_factual_minutes_by_actual_date_eb12ebfb), style = MaterialTheme.typography.titleMedium) }
            items(value.sources.days, key = { "day:" + it.date }) { day -> Card { Column(Modifier.fillMaxWidth().padding(14.dp)) { Text(day.date); KeyValue(quantityLabel("normal"), quantityMinutes(day.normalMinutes)); KeyValue(quantityLabel("overtime"), quantityMinutes(day.overtimeMinutes)); Text(inlineText(R.string.inline_approved_source_rows_f10f8f7a) + day.timesheetIds.size) } } }
            if (value.sources.richDays.isEmpty()) item { Notice(inlineText(R.string.inline_no_verified_detailed_attendance_calculatio_2aff4f22)) }
            items(value.sources.richDays) { rich -> Column { Text(rich.businessDate); Text(quantityLabel(if (rich.status == "verified") "verified" else "request_failed")); rich.reasonCodes.forEach { Text(quantityLabel(it)) }; if (rich.raw == null || rich.counted == null) Notice(inlineText(R.string.inline_detailed_input_is_unavailable_it_is_not_ze_f32a7fd7)) } }
        }
        item { Text(inlineText(R.string.inline_payable_minute_explanations_4130fbf8), style = MaterialTheme.typography.titleMedium) }
        if (value.mode == "allowance_only") item { Notice(inlineText(R.string.inline_allowance_only_statement_it_does_not_deter_f91526cb)) }
        else if (value.adjustments.isEmpty()) item { Text(inlineText(R.string.inline_no_adjustment_lines_in_this_saved_result_7dd12cdc)) }
        items(value.adjustments) { adjustment -> QuantityAdjustmentCard(adjustment, value.policyReferences) }
        item { Text(inlineText(R.string.inline_allowance_quantities_and_frozen_rates_e9546930), style = MaterialTheme.typography.titleMedium) }
        if (value.allowances.isEmpty()) item { Text(inlineText(R.string.inline_no_allowance_quantity_lines_in_this_saved_9900bfa2)) }
        items(value.allowances) { allowance -> QuantityAllowanceCard(allowance) }
    }
}

@Composable private fun QuantityPolicy(policy: QuantityPolicyReference) {
    var expanded by remember(policy.id) { mutableStateOf(false) }
    Card(Modifier.fillMaxWidth()) { Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text("${policy.name} · v${policy.revision}", fontWeight = FontWeight.SemiBold); Text("${policy.effectiveFrom} → ${policy.effectiveUntil ?: inlineText(R.string.inline_no_fixed_end_1d2b153f)}"); Text(policy.id, style = MaterialTheme.typography.bodySmall)
        policy.basis?.let { Text(quantityLabel(it)) }
        policy.allowance?.let { explanation ->
            Text(quantityLabel(explanation.measurement)); KeyValue(inlineText(R.string.inline_quantity_unit_2a774825), quantityLabel(explanation.unit))
            KeyValue(inlineText(R.string.inline_minimum_input_e54f3416), quantityMinutes(explanation.minimumMinutes))
            if (explanation.unit == "occurrence") Text(quantityLabel(explanation.occurrence))
            Text(if (explanation.perSite) inlineText(R.string.inline_measured_separately_by_site_f283ddde) else inlineText(R.string.inline_combined_across_authorized_sites_3693edd8))
            if (explanation.unit == "day") {
                Text(quantityLabel(explanation.dayMode))
                if (explanation.dayMode == "proportional") KeyValue(inlineText(R.string.inline_explicit_minutes_per_day_bcd72083), quantityMinutes(explanation.dailyMinutes))
            }
            if (explanation.unit == "fixed_period") { Text(quantityLabel(explanation.fixedPeriod)); Text(quantityLabel(explanation.proration)); Notice(inlineText(R.string.inline_the_monthly_cap_applies_across_all_effecti_f7d3600b)) }
            KeyValue(inlineText(R.string.inline_quantity_cap_d4cd6fa5), explanation.maximumQuantity?.exact() ?: inlineText(R.string.inline_no_explicit_cap_0edf1eb1))
            Text(inlineText(R.string.inline_stacking_group_40d587e2) + explanation.stackingGroup)
            Text(if (explanation.allowStacking) inlineText(R.string.inline_this_saved_rule_permits_stacking_other_ove_48427b74) else inlineText(R.string.inline_this_saved_rule_does_not_permit_overlappin_1cf65979))
        }
        if (policy.kind == "allowance" && policy.allowance == null) Text(inlineText(R.string.inline_no_allowance_explanation_was_saved_in_this_fb743220))
        if (!policy.steps.isNullOrEmpty()) {
            TextButton(onClick = { expanded = !expanded }) { Text(inlineText(R.string.inline_saved_rule_steps_d62d94bf)) }
            if (expanded) policy.steps.forEachIndexed { index, step ->
                Text("${index + 1}. ${quantityLabel(step.kind)} · ${quantityLabel(step.sourceMetric)}")
                Text(inlineText(R.string.inline_threshold_126d7a22) + quantityMinutes(step.thresholdMinutes) + " · " + (if (step.excludeThreshold) inlineText(R.string.inline_threshold_excluded_7df67f7e) else inlineText(R.string.inline_threshold_included_once_exceeded_368766e9)))
                Text("${quantityLabel(step.segmentMode)} · ${step.segmentMinutes} / ${step.deductMinutesPerSegment} " + inlineText(R.string.inline_min_segment_adjustment_3dac6b4a))
                Text(inlineText(R.string.inline_maximum_a808e4dd) + (step.maximumDeductionMinutes?.let(::quantityMinutes) ?: inlineText(R.string.inline_not_capped_by_this_field_557db46d)))
                Text(step.targetOrder.joinToString(" → ") { quantityLabel(it) })
            }
        }
    } }
}
@Composable private fun QuantityAdjustmentCard(value: QuantityAdjustment, policies: List<QuantityPolicyReference>) {
    var expanded by remember(value.policyId, value.businessDate) { mutableStateOf(false) }
    Card(Modifier.fillMaxWidth()) { Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(value.businessDate, fontWeight = FontWeight.SemiBold); Text(policies.singleOrNull { it.id == value.policyId }?.name ?: value.policyId)
        Text(inlineText(R.string.inline_before_remaining_minutes_b857d73f))
        value.before.entries().zip(value.remaining.entries()).forEach { (before, after) -> KeyValue(quantityLabel(before.first), "${before.second} → ${after.second}") }
        KeyValue(inlineText(R.string.inline_allocated_adjustment_316a4b71), quantityMinutes(value.deductedMinutes)); KeyValue(inlineText(R.string.inline_unapplied_quantity_5a49fe44), quantityMinutes(value.unappliedMinutes))
        TextButton(onClick = { expanded = !expanded }, modifier = Modifier.testTag("quantity-trace-${value.businessDate}")) { Text(inlineText(R.string.inline_explain_each_step_b18ed696)) }
        if (expanded) value.trace.forEach { trace ->
            HorizontalDivider(); Text(quantityLabel(trace.code)); Text(trace.date + " · " + trace.ruleId)
            trace.bucket?.let { Text(quantityLabel(it)) }; trace.inputMinutes?.let { KeyValue(inlineText(R.string.inline_input_bc09dfc4), quantityMinutes(it)) }
            trace.segmentCount?.let { KeyValue(inlineText(R.string.inline_segments_28490763), "$it") }; trace.requestedMinutes?.let { KeyValue(inlineText(R.string.inline_requested_adjustment_4fd797d9), quantityMinutes(it)) }
            trace.appliedMinutes?.let { KeyValue(inlineText(R.string.inline_applied_b15990f6), quantityMinutes(it)) }; trace.unappliedMinutes?.let { KeyValue(inlineText(R.string.inline_unapplied_af2ccdbb), quantityMinutes(it)) }
        }
    } }
}
@Composable private fun QuantityAllowanceCard(value: QuantityAllowance) {
    Card(Modifier.fillMaxWidth().testTag("quantity-allowance-${value.code}-${value.date}")) { Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(value.name, style = MaterialTheme.typography.titleMedium); Text(value.date)
        KeyValue(inlineText(R.string.inline_exact_quantity_0df34cc2), "${value.quantity.exact()} ${quantityLabel(value.unit)}", strong = true)
        Text(inlineText(R.string.inline_occurrence_key_7cc63890) + value.occurrenceKey, style = MaterialTheme.typography.bodySmall)
        when (value.rateVisibility) {
            "provided" -> value.rate?.let { Text(quantityLabel("provided")); Text(quantityRate(it, value.unit), Modifier.testTag("quantity-rate")) }
            "withheld" -> Text(quantityLabel("withheld"), Modifier.testTag("quantity-rate-withheld"))
            else -> Text(quantityLabel("rate_unavailable"))
        }
        Notice(inlineText(R.string.inline_amount_not_calculated_not_adopted_into_pay_c866d48a))
    } }
}
@Composable private fun QuantitySourceList(s: WorkQuantityState, c: WorkQuantityController) {
    if (s.statement == null) return
    LazyColumn(Modifier.testTag("quantity-source-list"), contentPadding = PaddingValues(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item { Notice(inlineText(R.string.inline_each_exact_source_is_checked_again_against_b1deb6f2)) }
        if (s.sources.items.isEmpty() && !s.loading) item { Text(inlineText(R.string.inline_no_source_records_available_7ddbcf78)) }
        items(s.sources.items, key = { it.type + ":" + it.id }) { source -> Card { Column(Modifier.fillMaxWidth().padding(14.dp)) {
            Text(quantityLabel(source.type)); Text(source.date); Text(source.id, style = MaterialTheme.typography.bodySmall); source.version?.let { Text("v$it") }
            if (source.mayOpen) TextButton(onClick = { c.openSource(source) }, enabled = !s.loading, modifier = Modifier.testTag("quantity-source-${source.id}")) { Text(inlineText(R.string.inline_read_exact_source_49067bb0)) }
            else Text(inlineText(R.string.inline_source_details_are_restricted_contact_hr_26abed56))
        } } }
        item { QuantityPager(s.sources, s.loading, "quantity-sources", { c.sources(it) }) }
    }
}
@Composable private fun QuantityTimesheet(s: WorkQuantityState) {
    val row = s.timesheet ?: return
    LazyColumn(Modifier.testTag("quantity-time-detail"), contentPadding = PaddingValues(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item { Text(row.personName, style = MaterialTheme.typography.titleMedium); Text(row.date); Text(row.id); Text(row.siteName); StatusBadge(row.status) }
        item { KeyValue(quantityLabel("normal"), quantityMinutes(row.normalMinutes)); KeyValue(quantityLabel("overtime"), quantityMinutes(row.otMinutes)) }
        item { Notice(inlineText(R.string.inline_current_exact_source_read_only_saved_quant_7568841d)) }
    }
}
@Composable private fun QuantityCalculation(s: WorkQuantityState) {
    val saved = s.calculation ?: return
    val preview = attendanceSchedulePreview(saved)
    LazyColumn(Modifier.testTag("quantity-calculation-detail"), contentPadding = PaddingValues(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item { Text(quantityLabel("attendance_calculation"), style = MaterialTheme.typography.titleMedium); Text(saved["id"]?.jsonPrimitive?.content.orEmpty()); Notice(inlineText(R.string.inline_saved_attendance_evidence_read_only_this_v_83f5f70d)) }
        saved["sourceCurrent"]?.jsonPrimitive?.booleanOrNull?.let { current -> item { Notice(if (current) inlineText(R.string.inline_saved_attendance_source_still_matches_5b596ad6) else inlineText(R.string.inline_attendance_source_has_changed_this_is_the_e2072276)) } }
        item { SchedulePreviewCard(preview, historical = true) }
    }
}
@Composable private fun <T> QuantityPager(page: Page<T>, loading: Boolean, prefix: String, select: (Int) -> Unit) {
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        TextButton(onClick = { select(page.page - 1) }, enabled = !loading && page.page > 1, modifier = Modifier.testTag("$prefix-previous")) { Text(inlineText(R.string.inline_previous_3438eb72)) }
        Text("${page.page} · ${page.total}", Modifier.padding(top = 12.dp))
        TextButton(onClick = { select(page.page + 1) }, enabled = !loading && page.page.toLong() * page.pageSize < page.total, modifier = Modifier.testTag("$prefix-next")) { Text(inlineText(R.string.inline_next_f9809aea)) }
    }
}
