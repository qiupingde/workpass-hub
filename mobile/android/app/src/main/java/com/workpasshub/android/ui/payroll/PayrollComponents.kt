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
import com.workpasshub.android.ui.SummaryAmount
import java.math.BigDecimal

internal fun payrollMoney(cents: Long) = "SGD " + BigDecimal.valueOf(cents, 2).toPlainString()
internal fun payrollClock(minutes: Int) = "${minutes / 60}:" + (minutes % 60).toString().padStart(2, '0')
internal fun payrollTime(value: Long?, zone: String) = PayrollDateDisplay.instant(value, zone) ?: "—"
@Composable internal fun payrollDateLabel(value: String?) = PayrollDateDisplay.date(value) ?: inlineText(R.string.inline_not_recorded_171cc647)
@Composable internal fun PayrollDateList(dates: List<String>) {
    Text(PayrollDateDisplay.compactDates(dates) ?: inlineText(R.string.inline_not_recorded_171cc647))
    if (dates.distinct().size > 3) com.workpasshub.android.ui.DetailSection(inlineText(R.string.inline_source_dates_8e687b3d)) {
        dates.distinct().sorted().forEach { Text(payrollDateLabel(it)) }
    }
}
@Composable internal fun payLabel(value: String): String = when (value) {
    "mine" -> inlineText(R.string.inline_mine_298b384d)
    "management" -> inlineText(R.string.inline_authorized_finance_scope_dae6a4c8)
    "draft" -> inlineText(R.string.inline_draft_ce895273)
    "approved" -> inlineText(R.string.inline_approved_bf557255)
    "void" -> inlineText(R.string.inline_voided_history_578766fe)
    "source" -> inlineText(R.string.inline_source_based_payroll_d728dd18)
    "legacy_manual", "legacy_visible" -> inlineText(R.string.inline_legacy_manual_payroll_7fc4e2de)
    "published" -> inlineText(R.string.inline_published_e9a862a4)
    "unpublished" -> inlineText(R.string.inline_not_published_1282564f)
    "withdrawn" -> inlineText(R.string.inline_publication_withdrawn_a2a92870)
    "unpaid" -> inlineText(R.string.inline_unpaid_b44cb863)
    "partially_paid" -> inlineText(R.string.inline_partially_paid_0340f938)
    "paid" -> inlineText(R.string.inline_paid_984e5182)
    "not_payable" -> inlineText(R.string.inline_not_currently_payable_1a2bcdd9)
    "minute" -> inlineText(R.string.inline_minutes_3098ef7e)
    "hour" -> inlineText(R.string.inline_hours_70015f7c)
    "day" -> inlineText(R.string.inline_days_f5861041)
    "occurrence" -> inlineText(R.string.inline_occurrences_23e04324)
    "period" -> inlineText(R.string.inline_periods_71fe0b42)
    "fixed_period" -> inlineText(R.string.inline_monthly_periods_a333886b)
    "earning" -> inlineText(R.string.inline_earning_40b62e40)
    "deduction" -> inlineText(R.string.inline_deduction_4ceb952e)
    "half_up" -> inlineText(R.string.inline_round_half_up_66e5e288)
    "down" -> inlineText(R.string.inline_round_down_f312f22f)
    "up" -> inlineText(R.string.inline_round_up_ba220ea2)
    "monthly_salary" -> inlineText(R.string.inline_monthly_salary_25844f0d)
    "normal_time" -> inlineText(R.string.inline_normal_time_27deb1b4)
    "premium_time" -> inlineText(R.string.inline_premium_time_d67fae47)
    "canonical_overtime" -> inlineText(R.string.inline_approved_actual_overtime_f5bc43a2)
    "early_ot" -> inlineText(R.string.inline_early_overtime_2e25313d)
    "late_ot" -> inlineText(R.string.inline_late_overtime_bba8b0a2)
    "rest_day" -> inlineText(R.string.inline_rest_day_work_f79c8182)
    "public_holiday" -> inlineText(R.string.inline_public_holiday_work_46fd0ba9)
    "allowance" -> inlineText(R.string.inline_allowance_0976f51c)
    "expense_claim" -> androidx.compose.ui.res.stringResource(R.string.payroll_approved_reimbursement)
    "reimbursement" -> androidx.compose.ui.res.stringResource(R.string.payroll_reimbursement)
    "unpaid_leave" -> inlineText(R.string.inline_unpaid_leave_ef2066f9)
    "absence" -> inlineText(R.string.inline_absence_b2e83909)
    "normal_adjustment" -> inlineText(R.string.inline_normal_time_adjustment_eafa7a24)
    "timesheet" -> inlineText(R.string.inline_timesheet_e1a7cd87)
    "attendance_calculation" -> inlineText(R.string.inline_saved_attendance_calculation_09a257a4)
    "quantity_statement" -> inlineText(R.string.inline_confirmed_work_quantities_c27aa849)
    "leave" -> inlineText(R.string.inline_leave_request_489ef8f6)
    "advance" -> inlineText(R.string.inline_advance_641c69f4)
    "allocation" -> inlineText(R.string.inline_advance_allocation_0ec582cc)
    "payroll_policy" -> inlineText(R.string.inline_frozen_payroll_policy_5d35322c)
    "manual_coverage" -> inlineText(R.string.inline_confirmed_coverage_declaration_34873734)
    "canonical" -> inlineText(R.string.inline_approved_actual_minutes_2fe86142)
    "rich_counted" -> inlineText(R.string.inline_verified_detailed_minutes_53dab059)
    "confirmed_adjusted" -> inlineText(R.string.inline_confirmed_adjusted_minutes_901a831a)
    "earliest_first" -> inlineText(R.string.inline_allocate_from_earliest_interval_4beabae1)
    "latest_first" -> inlineText(R.string.inline_allocate_from_latest_interval_4eb4a4da)
    "reserved" -> inlineText(R.string.inline_reserved_8608e680)
    "settled" -> inlineText(R.string.inline_settled_bf4fec27)
    "posted" -> inlineText(R.string.inline_posted_3ea75cc4)
    "reversed" -> inlineText(R.string.inline_reversed_540d79cd)
    "payroll_payment" -> inlineText(R.string.inline_payroll_payment_c8b51864)
    "payroll_reversal" -> inlineText(R.string.inline_payment_reversal_4e43b046)
    "payroll_ack_committed" -> inlineText(R.string.inline_read_acknowledgement_confirmed_by_the_serv_c82a9892)
    "payroll_unknown_outcome" -> inlineText(R.string.inline_the_previous_acknowledgement_is_not_yet_co_feec70e1)
    "payroll_recovery_unreadable", "payroll_request_changed" -> inlineText(R.string.inline_the_saved_acknowledgement_cannot_be_safely_b2a51f4b)
    "payroll_unavailable" -> inlineText(R.string.inline_payroll_information_is_unavailable_or_acce_61ed4380)
    "payroll_changed" -> inlineText(R.string.inline_the_publication_or_request_changed_refresh_0324c99e)
    "payroll_upgrade_required" -> inlineText(R.string.payroll_upgrade_required)
    "network_error", "request_failed" -> inlineText(R.string.inline_unable_to_reach_the_service_sensitive_deta_abccfdf3)
    "invalid_response" -> inlineText(R.string.inline_the_service_response_could_not_be_verified_7e80f206)
    else -> inlineText(R.string.inline_additional_information_contact_finance_for_a7b4ff81)
}
@Composable internal fun payTab(tab: PayrollTab) = when(tab) {
    PayrollTab.SUMMARY -> inlineText(R.string.inline_summary_98b6406b)
    PayrollTab.LINES -> inlineText(R.string.inline_pay_lines_fe8811bd)
    PayrollTab.SOURCES -> inlineText(R.string.inline_sources_af1cc7ce)
    PayrollTab.PROVENANCE -> inlineText(R.string.inline_whole_day_minutes_4f92c0ba)
    PayrollTab.SLICES -> inlineText(R.string.inline_actual_date_slices_83911ed6)
    PayrollTab.ROUNDING -> inlineText(R.string.inline_rounding_allocations_6ca4892b)
    PayrollTab.DEFERRED -> inlineText(R.string.inline_allowances_awaiting_month_end_7781907e)
    PayrollTab.ALLOCATIONS -> inlineText(R.string.inline_advance_allocations_18227b5e)
    PayrollTab.PAYMENTS -> inlineText(R.string.inline_payments_87f7b068)
    PayrollTab.LEAVE -> inlineText(R.string.inline_leave_balances_at_approval_e09b385c)
}
@Composable internal fun PayrollTotalsCard(value: PayrollTotals) {
    SummaryAmount(inlineText(R.string.inline_net_pay_3d1e0532), payrollMoney(value.netCents))
    HorizontalDivider(Modifier.padding(vertical = 6.dp))
    KeyValue(inlineText(R.string.inline_gross_29486427), payrollMoney(value.grossCents))
    KeyValue(inlineText(R.string.inline_other_deductions_e9a1bc1e), payrollMoney(value.otherDeductionsCents))
    KeyValue(inlineText(R.string.inline_advance_allocations_f4865610), payrollMoney(value.allocatedCents))
}
@Composable internal fun PayrollBucketRows(value: PayrollBuckets) {
    KeyValue(inlineText(R.string.inline_normal_minutes_67336002), "${value.normal}")
    KeyValue(inlineText(R.string.inline_early_overtime_minutes_3513c766), "${value.early_ot}")
    KeyValue(inlineText(R.string.inline_late_overtime_minutes_c7e5ffe9), "${value.late_ot}")
    KeyValue(inlineText(R.string.inline_rest_day_minutes_f7d48e64), "${value.rest_day}")
    KeyValue(inlineText(R.string.inline_public_holiday_minutes_205e0248), "${value.public_holiday}")
}
@Composable internal fun PayrollPolicyCard(value: PayrollPolicyReference) {
    Text("${value.name} · v${value.revision}")
    Text(payrollDateLabel(value.effectiveFrom) + " → " + (value.effectiveUntil?.let { payrollDateLabel(it) } ?: inlineText(R.string.inline_no_end_date_83e26931)))
    Text(payLabel(value.timeBasis)); Text(payLabel(value.actualDateAllocation))
    Text(inlineText(R.string.inline_applied_dates_4371ebb4)); PayrollDateList(value.appliedDates)
}
@Composable internal fun <T> PayrollPager(page: PayrollPage<T>?, loading: Boolean, prefix: String, action: (Int) -> Unit) {
    page ?: return
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        TextButton(onClick = { action(page.page - 1) }, enabled = !loading && page.page > 1, modifier = Modifier.testTag("$prefix-previous")) { Text(inlineText(R.string.inline_previous_3438eb72)) }
        Text("${page.page} · ${page.total}", Modifier.padding(top = 12.dp))
        TextButton(onClick = { action(page.page + 1) }, enabled = !loading && page.page.toLong() * page.pageSize < page.total, modifier = Modifier.testTag("$prefix-next")) { Text(inlineText(R.string.inline_next_f9809aea)) }
    }
}
