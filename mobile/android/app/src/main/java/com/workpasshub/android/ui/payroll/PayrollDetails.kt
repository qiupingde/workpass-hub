package com.workpasshub.android.ui.payroll

import com.workpasshub.android.R
import com.workpasshub.android.i18n.inlineText

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.workpasshub.android.data.*
import com.workpasshub.android.data.payroll.*
import com.workpasshub.android.ui.*
import com.workpasshub.android.ui.workquantity.quantityLabel
import kotlinx.serialization.json.*
import java.math.BigDecimal

@Composable internal fun PayrollLineCard(row: PayrollLine, s: PayrollSettlementState, c: PayrollSettlementController) {
    val label = systemPayrollLineKey(row)?.let { payLabel(it) } ?: customPayrollLineTitle(row)
    Card(Modifier.fillMaxWidth()) { Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(label, modifier = Modifier.testTag("payroll-line-label-${row.id}"), style = MaterialTheme.typography.titleMedium)
        PayrollMoneyRow(payLabel(row.type), payrollMoney(row.amountCents), strong = true)
        val explanation = payrollLineExplanation(row, label)
        PayrollDisclosure(s, "line-${row.id}", inlineText(R.string.inline_show_calculation_details_32e59809), inlineText(R.string.inline_hide_calculation_details_4dc55b31)) {
            Text(payLabel(row.category))
            if (row.kind == "legacy_manual") Notice(inlineText(R.string.inline_legacy_amount_only_no_quantity_rate_or_sou_7a33a603))
            if (row.kind != "legacy_manual") {
                val quantity = row.quantity!!.exact() + " " + payLabel(row.unit!!)
                val rate = row.rate?.let { payrollMoney(it.minorUnits) + " / " + PayrollExactFraction(it.per.numerator.toString(), it.per.denominator.toString()).exact() + " " + payLabel(row.unit) }
                Text(if (rate == null) quantity else "$quantity × $rate", Modifier.testTag("payroll-line-quantity-${row.id}"))
                Text(payLabel(row.rounding!!)); KeyValue(inlineText(R.string.inline_exact_amount_before_rounding_cents_3817c696), row.exactMinorUnits!!.exact())
                Text(inlineText(R.string.inline_source_dates_8e687b3d)); PayrollDateList(row.actualDates)
                row.policyReferences.forEach { PayrollPolicyCard(it) }
            }
            Text(explanation)
            row.windowRounding?.let { PayrollWindowRoundingCard(it, s, "line-${row.id}") }
            if (s.scope == "management") row.managementReason?.let { Text(it) }
        }
        if (row.sourceCount > 0 && s.detail?.canReadSources == true) TextButton(onClick = { c.lineSources(row) }, enabled = !s.loading, modifier = Modifier.testTag("payroll-line-sources-${row.id}")) { Text(inlineText(R.string.inline_read_this_line_s_sources_bb948751)) }
    } }
}
@Composable internal fun PayrollSourceCard(row: PayrollSource, s: PayrollSettlementState, c: PayrollSettlementController) {
    val ref = row.reference
    Card(Modifier.fillMaxWidth()) { Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(payLabel(ref.kind), style = MaterialTheme.typography.titleMedium); Text(systemPayrollSourceKey(ref)?.let { payLabel(it) } ?: ref.label); ref.businessDate?.let { KeyValue(inlineText(R.string.inline_business_date_ff7aa60f), payrollDateLabel(it)) }
        Text(if (row.adopted) inlineText(R.string.inline_adopted_at_approval_9f713e75) else inlineText(R.string.inline_source_reference_40894b69))
        row.quantity?.let { Text(it.exact() + " " + payLabel(row.quantityUnit.orEmpty())) }
        PayrollDisclosure(s, "source-${ref.key}", inlineText(R.string.inline_show_source_details_2c8af971), inlineText(R.string.inline_hide_source_details_324af30a)) {
            Text(inlineText(R.string.inline_source_dates_8e687b3d)); PayrollDateList(ref.actualDates)
            row.canonicalMinutes?.let { KeyValue(inlineText(R.string.inline_approved_actual_normal_minutes_4f70f158), "${it.normal}"); KeyValue(inlineText(R.string.inline_approved_actual_overtime_minutes_3247bf0d), "${it.overtime}") }
            row.selectedMinutes?.let { Text(inlineText(R.string.inline_selected_payable_quantities_27e46e15)); PayrollBucketRows(it) }
        }
        val canOpen = ref.canOpenRecord && ref.id != null && when(ref.kind) {
            "timesheet", "quantity_statement" -> true
            "attendance_calculation" -> ref.businessDate != null
            "leave" -> ref.leaveDetailScope in setOf("mine", "review")
            else -> false
        }
        if (canOpen) TextButton(onClick = { c.openRelated(row) }, enabled = !s.loading, modifier = Modifier.testTag("payroll-source-${ref.id}")) { Text(inlineText(R.string.inline_read_authorized_original_89495958)) }
        else Text(inlineText(R.string.inline_this_frozen_reference_does_not_provide_an_9fd0492f))
        if(row.issueCodes.isNotEmpty()) Notice(inlineText(R.string.inline_additional_source_checks_were_recorded_ask_c1ff40f7))
    } }
}
@Composable internal fun PayrollProvenanceCard(row: PayrollProvenance, s: PayrollSettlementState, c: PayrollSettlementController) {
    Card(Modifier.fillMaxWidth()) { Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(payrollDateLabel(row.businessDate), style = MaterialTheme.typography.titleMedium); Text(row.timezone); Text(payLabel(row.basis))
        Notice(inlineText(R.string.inline_whole_day_evidence_can_extend_outside_this_1ecbcae5))
        PayrollDisclosure(s, "provenance-${row.id}", inlineText(R.string.inline_show_whole_day_evidence_aea8c048), inlineText(R.string.inline_hide_whole_day_evidence_145c83e9)) {
            Text(payLabel(row.allocation)); PayrollDateList(row.completeActualDates)
            Text(inlineText(R.string.inline_before_rounding_b852b824)); PayrollBucketRows(row.fullDay.raw); Text(inlineText(R.string.inline_after_rounding_330cf02f)); PayrollBucketRows(row.fullDay.counted)
            row.fullDay.adjustmentBefore?.let { Text(inlineText(R.string.inline_quantity_before_adjustment_88de9377)); PayrollBucketRows(it) }
            row.fullDay.adjustmentRemaining?.let { Text(inlineText(R.string.inline_quantity_remaining_a0e674d1)); PayrollBucketRows(it) }
            Text(inlineText(R.string.inline_deducted_quantities_7df5c92e)); PayrollBucketRows(row.fullDay.deduction)
            Text(inlineText(R.string.inline_allocated_before_19f18e4b)); PayrollBucketRows(row.fullDay.allocatedBefore); Text(inlineText(R.string.inline_allocated_after_ae823d36)); PayrollBucketRows(row.fullDay.allocatedAfter)
            Text(inlineText(R.string.inline_business_date_anchor_policy_201a718b)); PayrollPolicyCard(row.anchorPolicy)
        }
        TextButton(onClick = { c.provenanceSlices(row) }, enabled = !s.loading, modifier = Modifier.testTag("payroll-provenance-${row.id}")) { Text(inlineText(R.string.inline_read_actual_date_slices_e13a5e4f)) }
    } }
}
@Composable internal fun PayrollSliceCard(row: PayrollTimeSlice, s: PayrollSettlementState) {
    Card(Modifier.fillMaxWidth()) { Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(payrollDateLabel(row.actualDate), style = MaterialTheme.typography.titleMedium); KeyValue(inlineText(R.string.inline_business_date_ff7aa60f), payrollDateLabel(row.businessDate)); Text(payrollClock(row.startMinute) + " → " + payrollClock(row.endMinute))
        Notice(if (row.includedInPeriod) inlineText(R.string.inline_included_in_this_settlement_window_445dbf38) else inlineText(R.string.inline_evidence_outside_this_window_not_charged_h_bc813f9f))
        PayrollDisclosure(s, "slice-${row.id}", inlineText(R.string.inline_show_minute_breakdown_542bd5ab), inlineText(R.string.inline_hide_minute_breakdown_14b3d42c)) {
            Text(inlineText(R.string.inline_before_adjustment_9c07a27c)); PayrollBucketRows(row.before); Text(inlineText(R.string.inline_deducted_quantity_f060b805)); PayrollBucketRows(row.deduction); Text(inlineText(R.string.inline_after_adjustment_e088d30e)); PayrollBucketRows(row.after)
        }
    } }
}
@Composable internal fun PayrollAllocationCard(row: PayrollAllocation, zone: String) {
    Card(Modifier.fillMaxWidth()) { Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(payLabel(row.currentStatus)); KeyValue(inlineText(R.string.inline_current_allocated_amount_087957a1), payrollMoney(row.amountCents)); KeyValue(inlineText(R.string.inline_adopted_amount_521a47a3), row.adoptedAmountCents?.let(::payrollMoney) ?: inlineText(R.string.inline_not_recorded_171cc647)); Text(payrollTime(row.observedAt, zone))
        row.installment?.let { Text(inlineText(R.string.inline_installment_b39265fd) + "${it.number}/${it.count}") }
    } }
}
@Composable internal fun PayrollPaymentCard(row: PayrollPayment, scope: String) {
    Card(Modifier.fillMaxWidth()) { Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(payLabel(row.kind), style = MaterialTheme.typography.titleMedium)
        SummaryAmount(payLabel(row.status), (if(row.kind == "payroll_reversal") "−" else "") + payrollMoney(row.amountCents))
        KeyValue(inlineText(R.string.inline_payment_date_efff0d0c), payrollDateLabel(row.paidOn))
        KeyValue(inlineText(R.string.inline_method_b349d78c), row.method)
        if (scope == "management" && (row.managementReference != null || row.managementReason != null)) DetailSection(inlineText(R.string.inline_finance_reference_6148d611)) {
            row.managementReference?.let { Text(it) }; row.managementReason?.let { Text(it) }
        }
    } }
}
@Composable internal fun PayrollLeaveCard(row: PayrollLeaveBalance) {
    fun amount(ticks: Long) = BigDecimal.valueOf(ticks).divide(BigDecimal.valueOf(row.ticksPerUnit.toLong())).stripTrailingZeros().toPlainString()
    Card(Modifier.fillMaxWidth()) { Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(payrollLeavePolicyName(row.policyName, row.policyKey, row.policyNameTranslations), style = MaterialTheme.typography.titleMedium)
        SummaryAmount(inlineText(R.string.inline_posted_available_80e08d02), "${amount(row.availableTicks)} ${payLabel(row.unit)}", row.year?.toString())
        KeyValue(inlineText(R.string.inline_reserved_3deef93e), amount(row.reservedTicks)); KeyValue(inlineText(R.string.inline_used_d0310968), amount(row.usedTicks))
        DetailSection(inlineText(R.string.inline_accrual_and_history_ac989311)) {
            KeyValue(inlineText(R.string.inline_unposted_accrual_ae3aa810), row.accrualDueTicks?.let(::amount) ?: inlineText(R.string.inline_unknown_at_approval_38c9ab34))
            row.futureTicks?.let { KeyValue(inlineText(R.string.inline_future_eligibility_29d57924), amount(it)) }; row.dueExpiryTicks?.let { KeyValue(inlineText(R.string.inline_awaiting_expiry_processing_3a243f80), amount(it)) }; row.expiredTicks?.let { KeyValue(inlineText(R.string.inline_expired_70446d7c), amount(it)) }
            if (!row.settlementDueYears.isNullOrEmpty()) Text(inlineText(R.string.inline_years_awaiting_settlement_5e24c67b) + row.settlementDueYears.joinToString(", "))
        }
        if (row.accrualDueIssueCode != null) Notice(inlineText(R.string.inline_unposted_accrual_requires_further_checking_a2a8583b))
        if (!row.includedInAvailable) Notice(inlineText(R.string.inline_closed_legacy_history_do_not_add_this_bala_4b5216fb))
    } }
}
@Composable internal fun PayrollRelated(s: PayrollSettlementState) {
    LazyColumn(Modifier.testTag("payroll-related"), contentPadding = PaddingValues(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item { Notice(inlineText(R.string.inline_current_authorized_original_record_read_on_6fd6abe2)) }
        s.time?.let { row -> item { Text(row.personName); Text(row.siteName); Text(payrollDateLabel(row.date)); StatusBadge(row.status); KeyValue(inlineText(R.string.inline_normal_minutes_67336002), "${row.normalMinutes}"); KeyValue(inlineText(R.string.inline_overtime_minutes_93129af4), "${row.otMinutes}") } }
        s.leave?.let { row -> item { Text(row.personName); Text(PayrollDateDisplay.period(row.startOn, row.endOn, fullMonthAsMonth = false) ?: "—"); StatusBadge(row.status); row.displayPolicyName()?.let { Text(it) }; row.durationMinutes?.let { KeyValue(inlineText(R.string.inline_leave_coverage_minutes_e6988afd), "$it") }; Text(row.reason) } }
        s.calculation?.let { saved -> item {
            saved["sourceCurrent"]?.jsonPrimitive?.booleanOrNull?.let { Notice(if(it) inlineText(R.string.inline_saved_source_still_matches_f131facf) else inlineText(R.string.inline_historical_source_changed_266c4f5b)) }
            SchedulePreviewCard(attendanceSchedulePreview(saved), historical = true)
        } }
        s.quantity?.let { value ->
            item { Text(value.personName); Text(PayrollDateDisplay.period(value.startOn, value.endOn, fullMonthAsMonth = false) ?: "—"); Text(quantityLabel(value.status)); Notice(inlineText(R.string.inline_original_quantity_record_not_another_payro_45a01123)) }
            if (value.preview.mode == "allowance_only") item { Text(inlineText(R.string.inline_allowance_only_statement_payable_minute_ad_65b8d921), Modifier.testTag("payroll-quantity-mode")) }
            value.preview.adjustments.forEach { row -> item { Text(payrollDateLabel(row.businessDate)); KeyValue(inlineText(R.string.inline_adjusted_minutes_deducted_745f89c8), "${row.deductedMinutes}") } }
            value.preview.allowances.forEach { row -> item {
                Text(row.name); Text(payrollDateLabel(row.date)); Text(PayrollExactFraction(row.quantity.numerator.toString(), row.quantity.denominator.toString()).exact() + " " + payLabel(row.unit))
                if (row.rateVisibility == "provided" && value.canReadRates && row.rate != null) {
                    Text(payrollMoney(row.rate.minorUnits) + " / " + PayrollExactFraction(row.rate.per.numerator.toString(), row.rate.per.denominator.toString()).exact() + " " + payLabel(row.unit))
                } else Text(if (row.rateVisibility == "withheld") inlineText(R.string.inline_rate_not_authorized_383126c1) else inlineText(R.string.inline_rate_not_recorded_f36e83c9))
            } }
        }
    }
}
