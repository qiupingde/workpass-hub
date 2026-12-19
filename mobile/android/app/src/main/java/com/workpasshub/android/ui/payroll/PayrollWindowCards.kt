package com.workpasshub.android.ui.payroll

import com.workpasshub.android.R
import com.workpasshub.android.i18n.inlineText

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.workpasshub.android.data.payroll.*
import com.workpasshub.android.ui.KeyValue
import com.workpasshub.android.ui.Notice

@Composable internal fun PayrollWindowPeriodRows(p: PayrollWindowPeriod, compact: Boolean = false) {
    Text(inlineText(R.string.inline_coverage_3f86dc11) + (if (p.kind == "legacy_month") inlineText(R.string.inline_not_recorded_171cc647) else PayrollDateDisplay.period(p.startOn, p.endOn, fullMonthAsMonth = compact) ?: "—"), Modifier.testTag("payroll-window-coverage"))
    Text(inlineText(R.string.inline_posting_month_375bea50) + (PayrollDateDisplay.month(p.postingMonth) ?: "—"), Modifier.testTag("payroll-window-posting"))
    if (!compact) {
        Text(when (p.kind) { "regular_window" -> inlineText(R.string.inline_regular_date_window_b8001ed0); "source_month" -> inlineText(R.string.inline_original_monthly_source_payroll_f5389f47); "adjustment_payable" -> inlineText(R.string.inline_adjustment_payable_8aef706f); else -> inlineText(R.string.inline_legacy_monthly_manual_payroll_4aa172ae) })
        if (p.kind != "legacy_month") Text(inlineText(R.string.inline_natural_months_2e3753e6) + p.naturalMonths.joinToString(", ") { PayrollDateDisplay.month(it) ?: "—" })
        p.scheduledPayOn?.let { KeyValue(inlineText(R.string.inline_scheduled_payment_date_3fafc450), payrollDateLabel(it)); Notice(inlineText(R.string.inline_this_date_is_a_payment_plan_not_proof_of_p_775f2db9)) }
        if (p.fixedAllowancePosting == "month_end") Notice(inlineText(R.string.inline_a_fixed_monthly_allowance_is_adopted_only_afee853b))
    }
}

@Composable internal fun PayrollWindowRoundingCard(value: PayrollWindowRounding, state: PayrollSettlementState, key: String) {
    Text(inlineText(R.string.inline_natural_month_rounding_99f4e1cc) + (PayrollDateDisplay.month(value.naturalMonth) ?: "—"))
    KeyValue(inlineText(R.string.inline_allocated_to_this_payroll_f8cb7bb7), payrollMoney(value.current.allocatedCents), strong = true)
    Column(Modifier.testTag("payroll-window-rounding-adjustment")) { KeyValue(inlineText(R.string.inline_rounding_adjustment_90243d60), payrollMoney(value.current.roundingAdjustmentCents)) }
    Notice(inlineText(R.string.inline_the_rounding_adjustment_explains_this_payr_c08efd72))
    PayrollDisclosure(state, "rounding-$key", inlineText(R.string.inline_show_rounding_evidence_81b0a2af), inlineText(R.string.inline_hide_rounding_evidence_43eea7e1)) {
        Text(payLabel(value.rounding))
        KeyValue(inlineText(R.string.inline_this_share_in_exact_minor_units_271ee2d1), value.current.exactMinorUnits.exact())
        KeyValue(inlineText(R.string.inline_this_share_rounded_on_its_own_fe9f900c), payrollMoney(value.current.standaloneRoundedCents))
        if (value.disclosure == "current_only") Notice(inlineText(R.string.inline_only_this_payroll_s_share_is_disclosed_amo_96f4a904))
        else {
            value.prior?.let { KeyValue(inlineText(R.string.inline_previous_cumulative_exact_minor_units_e6494216), it.exactMinorUnits.exact()); KeyValue(inlineText(R.string.inline_previous_cumulative_rounded_amount_17d344ea), payrollMoney(it.roundedCents)) }
            value.cumulative?.let { KeyValue(inlineText(R.string.inline_cumulative_exact_minor_units_9ead5212), it.exactMinorUnits.exact()); KeyValue(inlineText(R.string.inline_cumulative_rounded_amount_e6900685), payrollMoney(it.roundedCents)) }
        }
    }
}

@Composable internal fun PayrollRoundingAllocationCard(row: PayrollWindowRoundingAllocation, s: PayrollSettlementState) {
    Card(Modifier.fillMaxWidth()) { Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(if (row.kind == "reversal") inlineText(R.string.inline_reversed_allocation_5738d35d) else inlineText(R.string.inline_approved_allocation_36ea4383), style = MaterialTheme.typography.titleMedium)
        Text(payrollTime(row.createdAt, s.detail?.periodDetails?.timezone ?: s.configuration?.timezone ?: "Asia/Singapore"))
        if (row.kind == "reversal") Notice(inlineText(R.string.inline_this_event_reverses_the_original_allocatio_c22c3cf8))
        PayrollWindowRoundingCard(row.rounding, s, row.id)
    } }
}

@Composable internal fun PayrollDeferredAllowanceCard(row: PayrollWindowDeferredAllowance, s: PayrollSettlementState, c: PayrollSettlementController) {
    Card(Modifier.fillMaxWidth()) { Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(row.label, style = MaterialTheme.typography.titleMedium); Text(PayrollDateDisplay.month(row.naturalMonth) ?: "—")
        Notice(inlineText(R.string.inline_this_fixed_monthly_allowance_awaits_a_wind_97db183a))
        if (row.canOpenRecord) TextButton(onClick = { c.openDeferred(row) }, enabled = !s.loading, modifier = Modifier.testTag("payroll-deferred-open-${row.statementId}")) { Text(inlineText(R.string.inline_read_original_quantities_c5627e4a)) }
        else Text(inlineText(R.string.inline_the_original_record_is_not_available_withi_dba9c491))
    } }
}
