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
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.workpasshub.android.data.payroll.*
import com.workpasshub.android.ui.*

@Composable fun PayrollScreen(model: WorkPassViewModel) {
    val adjustments = model.adjustmentController.state.collectAsStateWithLifecycle().value
    if (adjustments != null && adjustments.view != AdjustmentView.ORIGINAL) {
        AdjustmentScreen(adjustments, model.adjustmentController) { model.adjustmentController.clear(); model.setMonth(adjustments.month) }
        return
    }
    val c = model.payrollController
    val s = c.state.collectAsStateWithLifecycle().value ?: return
    var confirmAck by remember(s.identity, s.payrollId) { mutableStateOf(false) }
    BackHandler(enabled = s.view != PayrollView.LIST) { c.back() }
    if (confirmAck) AlertDialog(onDismissRequest = { confirmAck = false }, title = { Text(inlineText(R.string.inline_confirm_read_99b54707)) },
        text = { Text(inlineText(R.string.inline_this_records_that_you_read_this_published_52e6e069)) },
        confirmButton = { TextButton(onClick = { confirmAck = false; c.acknowledge() }, enabled = !s.loading, modifier = Modifier.testTag("payroll-ack-confirm")) { Text(inlineText(R.string.inline_confirm_read_99b54707)) } },
        dismissButton = { TextButton(onClick = { confirmAck = false }) { Text(inlineText(R.string.inline_cancel_998b9c48)) } })
    Column(Modifier.fillMaxSize()) {
        if (adjustments?.view == AdjustmentView.ORIGINAL) TextButton(onClick = { c.clear(); model.adjustmentController.back() }, enabled = !s.loading, modifier = Modifier.testTag("payroll-back-adjustment")) { Text(inlineText(R.string.inline_back_to_adjustment_60176cc5)) }
        if (s.view != PayrollView.LIST) Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp), horizontalArrangement = Arrangement.SpaceBetween) {
            TextButton(onClick = { c.back() }, enabled = !s.loading, modifier = Modifier.testTag("payroll-back")) { Text(inlineText(R.string.inline_back_5db5cac5)) }
            TextButton(onClick = { c.refresh() }, enabled = !s.loading, modifier = Modifier.testTag("payroll-refresh")) { Text(inlineText(R.string.inline_refresh_cba212b1)) }
        }
        if (s.loading) LinearProgressIndicator(Modifier.fillMaxWidth().testTag("payroll-loading"))
        s.error?.let { Notice(payLabel(it)) }; s.message?.let { Notice(payLabel(it)) }
        s.pending?.let { Column(Modifier.padding(horizontal = 20.dp)) {
            Notice(inlineText(R.string.inline_a_previous_read_acknowledgement_is_awaitin_dc1f5226))
            TextButton(onClick = { c.recover() }, enabled = !s.loading, modifier = Modifier.testTag("payroll-recover")) { Text(inlineText(R.string.inline_check_original_receipt_2f378eee)) }
            if (s.receiptMissing) TextButton(onClick = { c.retryOriginal() }, enabled = !s.loading, modifier = Modifier.testTag("payroll-retry-original")) { Text(inlineText(R.string.inline_retry_the_unchanged_request_38f42211)) }
        } }
        when (s.view) { PayrollView.LIST -> PayrollList(s, model); PayrollView.DETAIL -> PayrollDetails(s, c) { confirmAck = true }; PayrollView.RELATED -> PayrollRelated(s) }
    }
}
@Composable private fun PayrollList(s: PayrollSettlementState, model: WorkPassViewModel) {
    val c = model.payrollController
    LazyColumn(Modifier.testTag("payroll-list"), contentPadding = PaddingValues(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item { WorkspaceFeatureHeader(inlineText(R.string.inline_payroll_5ffb9b5d), WorkspaceIcons.Payroll, WorkspaceAccent.GOLD, R.drawable.hr_payroll_v16) }
        item { Text(inlineText(R.string.inline_posting_month_filter_ad90c904), style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant); MonthSelector(s.month, model::setMonth, !s.loading, PayrollDateDisplay.month(s.month) ?: "—") }
        item { OutlinedButton(onClick = { c.clear(); model.adjustmentController.open(s.month) }, enabled = !s.loading, modifier = Modifier.testTag("payroll-adjustments")) { Text(inlineText(R.string.inline_payroll_adjustments_4be875bb)) } }
        s.configuration?.let { config -> item { Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (config.canReadMine) FilterChip(selected = s.scope == "mine", onClick = { c.list(scope = "mine") }, enabled = !s.loading, label = { Text(payLabel("mine")) }, modifier = Modifier.testTag("payroll-scope-mine"))
            if (config.canReadManagement) FilterChip(selected = s.scope == "management", onClick = { c.list(scope = "management") }, enabled = !s.loading, label = { Text(payLabel("management")) }, modifier = Modifier.testTag("payroll-scope-management"))
        } } }
        item { DetailSection(inlineText(R.string.inline_about_payroll_visibility_28ce8cd4)) { Text(inlineText(R.string.inline_your_source_based_payroll_becomes_visible_dd771e54), style = MaterialTheme.typography.bodyMedium) } }
        if (s.scope == "mine" && (s.records?.unsupportedLegacyCount ?: 0) > 0) item { Notice(inlineText(R.string.payroll_legacy_unavailable) + " (" + s.records!!.unsupportedLegacyCount + ")") }
        item { Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            (if (s.scope == "management") listOf("", "draft", "approved", "void") else listOf("", "approved", "void")).forEach { status -> FilterChip(selected = s.status == status, onClick = { c.list(status = status) }, enabled = !s.loading, label = { Text(if (status.isEmpty()) inlineText(R.string.inline_all_readable_statuses_081775bb) else payLabel(status)) }, modifier = Modifier.testTag("payroll-status-${status.ifEmpty { "all" }}")) }
        } }
        if (s.records?.items?.isEmpty() == true && !s.loading && s.error == null) item { WorkspaceEmptyCard(inlineText(R.string.inline_no_readable_payroll_for_this_posting_month_d33a1e49), artwork = null, icon = WorkspaceIcons.Payroll) }
        items(s.records?.items.orEmpty(), key = { it.id }) { row -> Card(Modifier.fillMaxWidth()) { Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            WorkspaceSectionHeading(row.personName, WorkspaceIcons.Payroll, WorkspaceAccent.GOLD)
            Text("${payLabel(row.status)} · ${payLabel(row.publicationStatus)}", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.primary)
            SummaryAmount(inlineText(R.string.inline_net_pay_3d1e0532), payrollMoney(row.totals.netCents))
            row.windowPeriod?.let { PayrollWindowPeriodRows(it, compact = true) } ?: Text((if (PayrollDateDisplay.coverageUnknown(row.mode, null)) inlineText(R.string.inline_posting_month_375bea50) else "") + (PayrollDateDisplay.month(row.period) ?: "—"))
            DetailSection(inlineText(R.string.inline_pay_composition_7089b779)) {
                Text(if(row.windowPeriod?.kind == "adjustment_payable") inlineText(R.string.inline_adjustment_payable_8aef706f) else payLabel(row.mode))
                KeyValue(inlineText(R.string.inline_gross_29486427), payrollMoney(row.totals.grossCents))
                KeyValue(inlineText(R.string.inline_other_deductions_e9a1bc1e), payrollMoney(row.totals.otherDeductionsCents))
                KeyValue(inlineText(R.string.inline_advance_allocations_f4865610), payrollMoney(row.totals.allocatedCents))
            }
            row.acknowledgedAt?.let { Text(inlineText(R.string.inline_read_c17e53dc) + payrollTime(it, row.windowPeriod?.timezone ?: s.configuration?.timezone ?: "Asia/Singapore")) }
            if (row.canOpenRecord) TextButton(onClick = { c.openSummary(row) }, enabled = !s.loading, modifier = Modifier.testTag("payroll-open-${row.id}")) { Text(inlineText(R.string.inline_read_payroll_details_bf9e0021)) }
        } } }
        item { PayrollPager(s.records, s.loading, "payroll-list") { c.list(it) } }
    }
}
@Composable private fun PayrollDetails(s: PayrollSettlementState, c: PayrollSettlementController, acknowledge: () -> Unit) {
    val d = s.detail ?: return; val zone = d.periodDetails.timezone
    Column {
        LazyColumn(Modifier.testTag("payroll-detail"), contentPadding = PaddingValues(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            item { PayrollOverviewCard(d) }
            item { PayrollDetailNavigation(d, s.tab, s.loading, c::tab) }
            val sectionTotal = when(s.tab) {
                PayrollTab.LINES -> s.lines?.total; PayrollTab.SOURCES -> s.sources?.total; PayrollTab.PROVENANCE -> s.provenances?.total
                PayrollTab.SLICES -> s.slices?.total; PayrollTab.ALLOCATIONS -> s.historicalAllocations?.total ?: s.allocations?.total; PayrollTab.PAYMENTS -> s.payments?.total
                PayrollTab.ROUNDING -> s.roundingAllocations?.total; PayrollTab.DEFERRED -> s.deferredAllowances?.total
                else -> null
            }
            if (sectionTotal == 0) item { Notice(inlineText(R.string.inline_no_records_are_available_in_this_section_00760cec)) }
            when(s.tab) {
                PayrollTab.SUMMARY -> {
                    item { Card(Modifier.fillMaxWidth()) { Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Text(inlineText(R.string.inline_pay_composition_7089b779), style = MaterialTheme.typography.titleMedium)
                        PayrollMoneyRow(inlineText(R.string.inline_gross_29486427), payrollMoney(d.totals.grossCents))
                        HorizontalDivider()
                        PayrollMoneyRow(inlineText(R.string.inline_other_deductions_e9a1bc1e), payrollMoney(d.totals.otherDeductionsCents))
                        PayrollMoneyRow(inlineText(R.string.inline_advance_allocations_f4865610), payrollMoney(d.totals.allocatedCents))
                        Text(if (d.status == "draft") inlineText(R.string.inline_draft_amounts_have_not_been_approved_017b91a7) else inlineText(R.string.inline_saved_payroll_amounts_current_payments_are_ae2cc02b), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    } } }
                    item { PayrollPrintAction(s, c) }
                    item { PublishedFinancialCard(d) }
                    item { PayrollPaymentBreakdown(d) }
                    d.adjustmentSettlement?.let { item { AdjustmentSettlementCard(it, d.periodDetails.timezone) } }
                    item { DetailSection(inlineText(R.string.inline_payroll_record_and_coverage_97d808b5)) {
                        Text(if(d.windowPeriod?.kind == "adjustment_payable") inlineText(R.string.inline_adjustment_payable_8aef706f) else payLabel(d.mode))
                        d.windowPeriod?.let { PayrollWindowPeriodRows(it) } ?: Text(if (PayrollDateDisplay.coverageUnknown(d.mode, null)) inlineText(R.string.inline_coverage_3f86dc11) + inlineText(R.string.inline_not_recorded_171cc647) else PayrollDateDisplay.period(d.periodDetails.startOn, d.periodDetails.endOn, fullMonthAsMonth = false) ?: "—")
                        KeyValue(inlineText(R.string.inline_timezone_e60a103f), zone)
                        d.frozenIdentity?.let { KeyValue(inlineText(R.string.inline_company_861038cc), it.companyName); KeyValue(inlineText(R.string.inline_employee_number_8f32c534), it.personCode); it.beneficiary?.let { beneficiary -> KeyValue(inlineText(R.string.inline_saved_beneficiary_8899e3a6), beneficiary.accountMasked) } }
                        d.approvedAt?.let { KeyValue(inlineText(R.string.inline_approved_at_c144ab8f), payrollTime(it, zone)) }
                    } }
                    if (d.sourceCurrent == true) item { DetailSection(inlineText(R.string.inline_show_source_details_2c8af971)) { Text(inlineText(R.string.inline_source_evidence_still_matches_this_saved_p_d35a7b81)) } }
                    d.publication?.let { publication -> item {
                        DetailSection(inlineText(R.string.inline_publication_and_read_record_6b0f3033)) {
                            KeyValue(inlineText(R.string.inline_published_at_5b5b3199), payrollTime(publication.publishedAt, zone)); KeyValue(inlineText(R.string.inline_published_content_version_9beaa518), publication.contentVersion.toString()); publication.acknowledgement?.let { KeyValue(inlineText(R.string.inline_read_at_3f73eb7d), payrollTime(it.acknowledgedAt, zone)) }
                        }
                        Notice(inlineText(R.string.inline_read_acknowledgement_is_not_proof_of_payme_24b538c6))
                        if (s.scope == "mine" && publication.canAcknowledge && d.status == "approved") Button(onClick = acknowledge, enabled = !s.loading && s.pending == null, modifier = Modifier.testTag("payroll-ack")) { Text(inlineText(R.string.inline_confirm_read_99b54707)) }
                    } }
                    if (d.employeeNote.isNotBlank()) item { Text(d.employeeNote) }
                    if (s.scope == "management" && !d.managementNote.isNullOrBlank()) item { Text(d.managementNote) }
                    listOfNotNull(d.replacesPayrollId, d.replacedByPayrollId).distinct().forEach { linked -> item { TextButton(onClick = { c.detail(linked) }, enabled = !s.loading) { Text(inlineText(R.string.inline_read_linked_payroll_history_f6b501ee)) } } }
                }
                PayrollTab.LINES -> {
                    listOf("earning", "deduction").forEach { type ->
                        val rows = s.lines?.items.orEmpty().filter { it.type == type }
                        if (rows.isNotEmpty()) {
                            item { Text(payLabel(type), Modifier.testTag("payroll-group-$type"), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold) }
                            items(rows, key = { it.id }) { PayrollLineCard(it, s, c) }
                        }
                    }
                    item { PayrollPager(s.lines, s.loading, "payroll-lines") { c.sectionPage(it) } }
                }
                PayrollTab.SOURCES -> {
                    item { Notice(inlineText(R.string.inline_saved_adoption_evidence_stays_separate_fro_5be50171)) }
                    items(s.sources?.items.orEmpty(), key = { it.reference.key }) { PayrollSourceCard(it, s, c) }; item { PayrollPager(s.sources, s.loading, "payroll-sources") { c.sectionPage(it) } }
                }
                PayrollTab.PROVENANCE -> { items(s.provenances?.items.orEmpty(), key = { it.id }) { PayrollProvenanceCard(it, s, c) }; item { PayrollPager(s.provenances, s.loading, "payroll-provenances") { c.sectionPage(it) } } }
                PayrollTab.SLICES -> { items(s.slices?.items.orEmpty(), key = { it.id }) { PayrollSliceCard(it, s) }; item { PayrollPager(s.slices, s.loading, "payroll-slices") { c.sectionPage(it) } } }
                PayrollTab.ROUNDING -> { items(s.roundingAllocations?.items.orEmpty(), key = { it.id }) { PayrollRoundingAllocationCard(it, s) }; item { PayrollPager(s.roundingAllocations, s.loading, "payroll-rounding") { c.sectionPage(it) } } }
                PayrollTab.DEFERRED -> { items(s.deferredAllowances?.items.orEmpty(), key = { "${it.statementId}:${it.occurrenceKey}:${it.code}" }) { PayrollDeferredAllowanceCard(it, s, c) }; item { PayrollPager(s.deferredAllowances, s.loading, "payroll-deferred") { c.sectionPage(it) } } }
                PayrollTab.ALLOCATIONS -> {
                    if (s.scope == "mine") {
                        item { Text(inlineText(R.string.payroll_historical_allocations_notice)) }
                        items(s.historicalAllocations?.items.orEmpty(), key = { it.id }) { row -> Card(Modifier.fillMaxWidth()) { Column(Modifier.padding(16.dp)) { PayrollMoneyRow(inlineText(R.string.payroll_historical_allocation_amount), payrollMoney(row.amountCents)); Text(payrollTime(row.adoptedAt, zone)) } } }
                        item { PayrollPager(s.historicalAllocations, s.loading, "payroll-allocations") { c.sectionPage(it) } }
                    } else {
                        item { Notice(inlineText(R.string.inline_frozen_adopted_deductions_and_current_allo_21d874da)) }
                        items(s.allocations?.items.orEmpty(), key = { it.id }) { PayrollAllocationCard(it, zone) }; item { PayrollPager(s.allocations, s.loading, "payroll-allocations") { c.sectionPage(it) } }
                    }
                }
                PayrollTab.PAYMENTS -> { items(s.payments?.items.orEmpty(), key = { it.id }) { PayrollPaymentCard(it, s.scope) }; item { PayrollPager(s.payments, s.loading, "payroll-payments") { c.sectionPage(it) } } }
                PayrollTab.LEAVE -> {
                    val snapshot = d.leaveSnapshot
                    if (snapshot == null) item { Notice(inlineText(R.string.inline_no_leave_balance_snapshot_was_recorded_for_1637d63d)) }
                    else {
                        item { Text(inlineText(R.string.inline_posted_balance_at_approval_2b159119) + payrollTime(snapshot.asOf, zone)); Text(inlineText(R.string.inline_effective_date_c964beb6) + (PayrollDateDisplay.date(snapshot.effectiveDate) ?: "—")); Notice(inlineText(R.string.inline_days_and_minutes_remain_separate_unposted_25d2cbd8)) }
                        items(snapshot.balances, key = { it.accountId ?: (it.policyKey + ":" + it.year) }) { PayrollLeaveCard(it) }
                    }
                }
            }
        }
    }
}
