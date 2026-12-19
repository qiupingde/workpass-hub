package com.workpasshub.android.ui.payroll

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
import com.workpasshub.android.data.payroll.*
import com.workpasshub.android.ui.*

@Composable internal fun AdjustmentScreen(s: AdjustmentState, c: AdjustmentController, exit: () -> Unit) {
    var confirm by remember(s.identity, s.caseId) { mutableStateOf(false) }
    BackHandler { if (s.view == AdjustmentView.LIST) exit() else c.back() }
    if (confirm) AlertDialog(onDismissRequest = { confirm = false }, title = { Text(inlineText(R.string.inline_confirm_read_99b54707)) },
        text = { Text(inlineText(R.string.inline_this_records_that_you_read_this_exact_publ_10380060)) },
        confirmButton = { TextButton(onClick = { confirm = false; c.acknowledge() }, enabled = !s.loading, modifier = Modifier.testTag("adjustment-ack-confirm")) { Text(inlineText(R.string.inline_confirm_read_99b54707)) } },
        dismissButton = { TextButton(onClick = { confirm = false }) { Text(inlineText(R.string.inline_cancel_998b9c48)) } })
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp), horizontalArrangement = Arrangement.SpaceBetween) {
            TextButton(onClick = { if (s.view == AdjustmentView.LIST) exit() else c.back() }, enabled = !s.loading, modifier = Modifier.testTag("adjustment-back")) { Text(if(s.view == AdjustmentView.LIST) inlineText(R.string.inline_back_to_payroll_660b171a) else inlineText(R.string.inline_back_5db5cac5)) }
            TextButton(onClick = { c.refresh() }, enabled = !s.loading, modifier = Modifier.testTag("adjustment-refresh")) { Text(inlineText(R.string.inline_refresh_cba212b1)) }
        }
        if(s.loading) LinearProgressIndicator(Modifier.fillMaxWidth().testTag("adjustment-loading"))
        s.error?.let { Notice(payLabel(it)) }; s.message?.let { Notice(payLabel(it)) }
        s.pending?.let { Column(Modifier.padding(horizontal = 20.dp)) {
            Notice(inlineText(R.string.inline_a_previous_adjustment_read_acknowledgement_08cacff2))
            TextButton(onClick = { c.recover() }, enabled = !s.loading, modifier = Modifier.testTag("adjustment-recover")) { Text(inlineText(R.string.inline_check_original_receipt_2f378eee)) }
            if (s.receiptMissing) TextButton(onClick = { c.retryOriginal() }, enabled = !s.loading, modifier = Modifier.testTag("adjustment-retry-original")) { Text(inlineText(R.string.inline_retry_the_unchanged_request_38f42211)) }
        } }
        if (s.view == AdjustmentView.LIST) AdjustmentList(s, c) else AdjustmentDetails(s, c) { confirm = true }
    }
}
@Composable private fun AdjustmentList(s: AdjustmentState, c: AdjustmentController) {
    LazyColumn(Modifier.testTag("adjustment-list"), contentPadding = PaddingValues(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item { Text(inlineText(R.string.inline_payroll_adjustments_4be875bb), style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold); Text(inlineText(R.string.inline_posting_month_filter_ad90c904)); MonthSelector(s.month, { c.changeMonth(it) }, !s.loading, PayrollDateDisplay.month(s.month) ?: "—") }
        s.configuration?.let { config -> item { Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (config.canReadMine) FilterChip(selected = s.scope == "mine", onClick = { c.list(scope = "mine") }, enabled = !s.loading, label = { Text(payLabel("mine")) }, modifier = Modifier.testTag("adjustment-scope-mine"))
            if (config.canReadManagement) FilterChip(selected = s.scope == "management", onClick = { c.list(scope = "management") }, enabled = !s.loading, label = { Text(payLabel("management")) }, modifier = Modifier.testTag("adjustment-scope-management"))
        } } }
        item { DetailSection(inlineText(R.string.inline_about_payroll_adjustments_7d88b902)) { Text(inlineText(R.string.inline_each_adjustment_keeps_its_own_approval_pub_b4eb2430)) } }
        if (s.scope == "management") item { Notice(inlineText(R.string.inline_this_mobile_view_is_read_only_finance_mana_887bc3f8)); Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf("", "draft", "approved", "cancelled").forEach { status -> FilterChip(selected = s.status == status, onClick = { c.list(status = status) }, enabled = !s.loading, label = { Text(if(status.isEmpty()) inlineText(R.string.inline_all_readable_statuses_081775bb) else adjustmentStatus(status)) }, modifier = Modifier.testTag("adjustment-status-${status.ifEmpty { "all" }}")) }
        } }
        if (s.records?.items?.isEmpty() == true && !s.loading && s.error == null) item { WorkspaceEmptyCard(inlineText(R.string.inline_no_readable_adjustments_for_this_posting_m_8b2fd372)) }
        items(s.records?.items.orEmpty(), key = { it.id }) { row -> Card(Modifier.fillMaxWidth()) { Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(row.person.name, style = MaterialTheme.typography.titleMedium)
            Text(PayrollDateDisplay.period(row.startOn, row.endOn, fullMonthAsMonth = false) ?: inlineText(R.string.inline_not_recorded_171cc647), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Text("${adjustmentStatus(row.status)} · ${if(row.publication == null) payLabel("unpublished") else payLabel(row.publication.status)}", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.primary)
            AdjustmentEffectCard(row.effect)
            KeyValue(inlineText(R.string.inline_posting_month_6109ae1c), PayrollDateDisplay.month(row.postingMonth) ?: inlineText(R.string.inline_not_recorded_171cc647)); KeyValue(inlineText(R.string.inline_scheduled_payment_date_5089b60c), payrollDateLabel(row.scheduledPayOn))
            TextButton(onClick = { c.openSummary(row) }, enabled = !s.loading, modifier = Modifier.testTag("adjustment-open-${row.id}")) { Text(inlineText(R.string.inline_read_adjustment_7f645e57)) }
        } } }
        item { PayrollPager(s.records, s.loading, "adjustment-list") { c.list(it) } }
    }
}
@Composable private fun AdjustmentDetails(s: AdjustmentState, c: AdjustmentController, acknowledge: () -> Unit) {
    val d = s.detail ?: return
    Column {
        Column(Modifier.padding(horizontal = 20.dp)) {
            Text(d.person.name, style = MaterialTheme.typography.titleMedium)
            Text(PayrollDateDisplay.period(d.startOn, d.endOn, fullMonthAsMonth = false) ?: inlineText(R.string.inline_not_recorded_171cc647))
            KeyValue(inlineText(R.string.inline_timezone_e60a103f), d.timezone)
        }
        Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            AdjustmentTab.entries.filter { it != AdjustmentTab.CASH_RETURNS || s.scope == "management" }.forEach { tab -> FilterChip(selected = s.tab == tab, onClick = { c.tab(tab) }, enabled = !s.loading, label = { Text(adjustmentTab(tab)) }, modifier = Modifier.testTag("adjustment-tab-${tab.name.lowercase()}")) }
        }
        LazyColumn(Modifier.testTag("adjustment-detail"), contentPadding = PaddingValues(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            when(s.tab) {
                AdjustmentTab.SUMMARY -> {
                    item { Card(Modifier.fillMaxWidth()) { Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Text(adjustmentStatus(d.status), style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary)
                        AdjustmentEffectCard(d.effect)
                        HorizontalDivider()
                        KeyValue(inlineText(R.string.inline_posting_month_6109ae1c), PayrollDateDisplay.month(d.postingMonth) ?: inlineText(R.string.inline_not_recorded_171cc647))
                        KeyValue(inlineText(R.string.inline_scheduled_payment_date_5089b60c), payrollDateLabel(d.scheduledPayOn))
                        Text(inlineText(R.string.inline_this_saved_adjustment_is_not_an_instructio_a989e7e2), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    } } }
                    item { AdjustmentSettlementCard(d.currentSettlement, d.timezone) }
                    if (d.employeeNote.isNotBlank()) item { Text(d.employeeNote) }
                    if (s.scope == "management" && !d.managementReason.isNullOrBlank()) item { Text(d.managementReason) }
                    d.originalPayroll?.takeIf { it.canOpenRecord }?.let { item { TextButton(onClick = { c.openOriginal() }, enabled = !s.loading, modifier = Modifier.testTag("adjustment-original")) { Text(inlineText(R.string.inline_read_original_payroll_14065e10)) } } }
                    if (s.scope == "management" && d.payablePayroll != null) item { TextButton(onClick = { c.openPayable() }, enabled = !s.loading, modifier = Modifier.testTag("adjustment-payable")) { Text(inlineText(R.string.inline_read_this_adjustment_s_payable_record_043537a9)) } }
                    d.publication?.let { pub -> item {
                        AdjustmentPublicationCard(pub, d.timezone)
                        Notice(inlineText(R.string.inline_read_acknowledgement_does_not_confirm_rece_fb1b69e9))
                        if (s.scope == "mine" && pub.canAcknowledge && d.status == "approved") Button(onClick = acknowledge, enabled = !s.loading && s.pending == null, modifier = Modifier.testTag("adjustment-ack")) { Text(inlineText(R.string.inline_confirm_read_99b54707)) }
                    } }
                }
                AdjustmentTab.LINES -> {
                    items(s.lines?.items.orEmpty(), key = { it.id }) { row -> AdjustmentLineCard(row, s) }
                    item { AdjustmentEmpty(s.lines?.total); PayrollPager(s.lines, s.loading, "adjustment-lines") { c.sectionPage(it) } }
                }
                AdjustmentTab.SOURCES -> {
                    item { Notice(inlineText(R.string.inline_these_are_the_original_frozen_source_quant_d539d81d)) }
                    items(s.sources?.items.orEmpty(), key = { it.reference.key }) { row -> Card { Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(systemPayrollSourceKey(row.reference)?.let { payLabel(it) } ?: row.reference.label, style = MaterialTheme.typography.titleMedium)
                        Text(payLabel(row.reference.kind)); row.reference.businessDate?.let { KeyValue(inlineText(R.string.inline_business_date_ff7aa60f), payrollDateLabel(it)) }
                        row.quantity?.let { KeyValue(inlineText(R.string.inline_frozen_quantity_954bd9ff), it.exact()) }
                        row.canonicalMinutes?.let { KeyValue(inlineText(R.string.inline_normal_minutes_67336002), it.normal.toString()); KeyValue(inlineText(R.string.inline_overtime_minutes_93129af4), it.overtime.toString()) }
                    } } }
                    item { AdjustmentEmpty(s.sources?.total); PayrollPager(s.sources, s.loading, "adjustment-sources") { c.sectionPage(it) } }
                }
                AdjustmentTab.PUBLICATIONS -> {
                    items(s.publications?.items.orEmpty(), key = { it.id }) { AdjustmentPublicationCard(it, d.timezone) }
                    item { AdjustmentEmpty(s.publications?.total); PayrollPager(s.publications, s.loading, "adjustment-publications") { c.sectionPage(it) } }
                }
                AdjustmentTab.CASH_RETURNS -> {
                    item { Notice(inlineText(R.string.inline_recorded_cash_returns_are_separate_from_pa_8df21262)) }
                    items(s.cashReturns?.items.orEmpty(), key = { it.id }) { row -> Card { Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(if(row.kind == "cash_return") inlineText(R.string.inline_actual_cash_return_5ae776a7) else inlineText(R.string.inline_cash_return_reversal_59dcd64b)); Text(payrollMoney(row.amountCents)); Text(payrollDateLabel(row.occurredOn)); Text(payLabel(row.status)); Text(row.reference); Text(row.reason)
                    } } }
                    item { AdjustmentEmpty(s.cashReturns?.total); PayrollPager(s.cashReturns, s.loading, "adjustment-cash-returns") { c.sectionPage(it) } }
                }
            }
        }
    }
}
@Composable private fun AdjustmentEmpty(total: Int?) { if (total == 0) Notice(inlineText(R.string.inline_no_readable_records_in_this_section_dbd11995)) }
@Composable internal fun AdjustmentEffectCard(effect: AdjustmentEffect) {
    val title = when(effect.direction) { "payable" -> inlineText(R.string.inline_increase_in_entitlement_681528f8); "recoverable" -> inlineText(R.string.inline_decrease_in_entitlement_c30a4834); else -> inlineText(R.string.inline_no_change_in_entitlement_b7179237) }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.padding(vertical = 6.dp)) {
        Text(title, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(payrollMoney(effect.amountCents), style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.primary, modifier = Modifier.testTag("adjustment-frozen-effect"))
    }
}
@Composable internal fun AdjustmentSettlementCard(value: AdjustmentSettlement, timezone: String) {
    Card(Modifier.fillMaxWidth()) { Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(inlineText(R.string.inline_current_settlement_for_the_original_payrol_ba529cff), style = MaterialTheme.typography.titleMedium)
        if (value.availability == "unavailable") Text(inlineText(R.string.inline_settlement_information_is_unavailable_3cce826f), modifier = Modifier.testTag("adjustment-settlement-unavailable"))
        else {
            SummaryAmount(inlineText(R.string.inline_available_to_pay_de7b712a), payrollMoney(value.availableToPayCents!!))
            KeyValue(inlineText(R.string.inline_payable_cdccf869), payrollMoney(value.payableCents!!))
            KeyValue(inlineText(R.string.inline_recoverable_d263b91a), payrollMoney(value.recoverableCents!!))
            DetailSection(inlineText(R.string.inline_settlement_breakdown_c8f69ea3)) {
                KeyValue(inlineText(R.string.inline_bank_reserved_3c5d8289), payrollMoney(value.bankReservedCents!!))
                KeyValue(inlineText(R.string.inline_actual_payments_fe3df7ae), payrollMoney(value.paidCents!!))
                KeyValue(inlineText(R.string.inline_actual_returns_572b791e), payrollMoney(value.returnedCents!!))
                KeyValue(inlineText(R.string.inline_observed_at_12c03959), payrollTime(value.observedAt, timezone))
            }
            Text(inlineText(R.string.inline_balances_belong_to_this_original_payroll_a_b0537bbb), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        if (value.availability == "unavailable") KeyValue(inlineText(R.string.inline_observed_at_12c03959), payrollTime(value.observedAt, timezone))
    } }
}
@Composable private fun AdjustmentLineCard(row: AdjustmentLine, s: AdjustmentState) {
    var expanded by remember(s.identity, s.caseId, s.detail?.calculationId, row.id) { mutableStateOf(false) }
    Card(Modifier.fillMaxWidth()) { Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(if (row.category in setOf("monthly_salary", "normal_time", "unpaid_leave", "absence", "normal_adjustment")) payLabel(row.category) else row.label, style = MaterialTheme.typography.titleMedium, modifier = Modifier.testTag("adjustment-line-label-${row.id}")); AdjustmentEffectCard(row.effect)
        KeyValue(inlineText(R.string.inline_frozen_quantity_954bd9ff), row.quantity.exact() + " " + payLabel(row.unit))
        row.rate?.let { KeyValue(inlineText(R.string.inline_applied_rate_f7ddbd5e), adjustmentRateText(it, row.unit)) }
            ?: Text(inlineText(R.string.inline_rates_vary_by_effective_date_expand_the_ca_82605a2c))
        Text(row.employeeExplanation)
        TextButton(onClick = { expanded = !expanded }, modifier = Modifier.testTag("adjustment-line-evidence-${row.id}")) { Text(if(expanded) inlineText(R.string.inline_hide_calculation_evidence_bb601956) else inlineText(R.string.inline_show_calculation_evidence_1455611d)) }
        if(expanded) {
            Text(payLabel(row.type)); KeyValue(inlineText(R.string.inline_source_count_55f92f38), row.sourceCount.toString())
            row.rateSegments.forEach { segment ->
                PayrollDateList(segment.actualDates); KeyValue(inlineText(R.string.inline_frozen_segment_quantity_5151d3d6), segment.quantity.exact() + " " + payLabel(row.unit)); KeyValue(inlineText(R.string.inline_applied_rate_f7ddbd5e), adjustmentRateText(segment.rate, row.unit)); Text(payLabel(segment.rate.rounding))
            }
            if(s.scope == "management") { row.beforeCents?.let { KeyValue(inlineText(R.string.inline_previous_valuation_8afa7aad), payrollMoney(it)) }; row.targetCents?.let { KeyValue(inlineText(R.string.inline_target_valuation_7bccc5f4), payrollMoney(it)) } }
        }
    } }
}
@Composable private fun adjustmentRateText(rate: AdjustmentRate, unit: String): String {
    val per = PayrollExactFraction(rate.per.numerator.toString(), rate.per.denominator.toString()).exact()
    return payrollMoney(rate.minorUnits) + " / $per " + payLabel(unit)
}
@Composable private fun AdjustmentPublicationCard(pub: AdjustmentPublication, timezone: String) {
    Card(Modifier.fillMaxWidth()) { Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(payLabel(pub.status), style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary)
        KeyValue(inlineText(R.string.inline_published_at_5b5b3199), payrollTime(pub.publishedAt, timezone))
        DetailSection(inlineText(R.string.inline_publication_record_0fc9fa29)) {
            KeyValue(inlineText(R.string.inline_published_revision_4dc70213), pub.revision.toString())
            pub.acknowledgement?.let { KeyValue(inlineText(R.string.inline_read_at_3f73eb7d), payrollTime(it.acknowledgedAt, timezone)) }
            pub.withdrawnAt?.let { KeyValue(inlineText(R.string.inline_withdrawn_at_57d63860), payrollTime(it, timezone)) }
        }
    } }
}
@Composable private fun adjustmentStatus(status: String) = if(status == "cancelled") inlineText(R.string.inline_cancelled_draft_c54cd1a6) else payLabel(status)
@Composable private fun adjustmentTab(tab: AdjustmentTab) = when(tab) {
    AdjustmentTab.SUMMARY -> inlineText(R.string.inline_summary_98b6406b)
    AdjustmentTab.LINES -> inlineText(R.string.inline_adjusted_lines_479325e7)
    AdjustmentTab.SOURCES -> inlineText(R.string.inline_frozen_sources_fbdc5b36)
    AdjustmentTab.PUBLICATIONS -> inlineText(R.string.inline_publications_cf85a112)
    AdjustmentTab.CASH_RETURNS -> inlineText(R.string.inline_cash_returns_03116ed2)
}
