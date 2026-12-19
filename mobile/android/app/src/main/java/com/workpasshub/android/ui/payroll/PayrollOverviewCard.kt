package com.workpasshub.android.ui.payroll

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.workpasshub.android.R
import com.workpasshub.android.data.payroll.PayrollDetail
import com.workpasshub.android.i18n.inlineText
import com.workpasshub.android.ui.DetailSection
import com.workpasshub.android.ui.KeyValue
import com.workpasshub.android.ui.Notice

/** A payment ledger is separate from the approved amount owed. Never label net pay as paid. */
@Composable internal fun PayrollOverviewCard(d: PayrollDetail) {
    Card(Modifier.fillMaxWidth().testTag("payroll-overview"), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)) {
        Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(if (PayrollDateDisplay.coverageUnknown(d.mode, d.windowPeriod)) inlineText(R.string.inline_posting_month_375bea50) + (PayrollDateDisplay.month(d.period) ?: "—") else PayrollDateDisplay.period(d.periodDetails.startOn, d.periodDetails.endOn) ?: "—",
                Modifier.testTag("payroll-period"), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold)
            if (PayrollDateDisplay.coverageUnknown(d.mode, d.windowPeriod)) Text(inlineText(R.string.inline_coverage_3f86dc11) + inlineText(R.string.inline_not_recorded_171cc647))
            Text(d.frozenIdentity?.personName ?: d.personName, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            if (d.windowPeriod?.kind == "adjustment_payable") Text(inlineText(R.string.inline_adjustment_payable_8aef706f), style = MaterialTheme.typography.labelLarge)
            val attention = d.status != "approved" || d.publicationStatus == "withdrawn"
            Text("${payLabel(d.status)} · ${payLabel(d.publicationStatus)}", Modifier.testTag("payroll-record-status"),
                style = MaterialTheme.typography.labelLarge, color = if (attention) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant)
            Column(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(inlineText(R.string.inline_net_pay_3d1e0532), style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
                // Give the amount the card's entire content width, including at large font scales.
                // Keep the exact currency/amount text and allow wrapping rather than intrinsic-width clipping.
                Text(payrollMoney(d.totals.netCents), Modifier.fillMaxWidth().testTag("payroll-net-amount"),
                    style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.primary)
            }
            HorizontalDivider()
            Text(inlineText(R.string.inline_current_payment_status_620a8771), style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
            if (d.currentPayment.status == "unavailable") {
                Text(inlineText(R.string.inline_settlement_information_is_unavailable_3cce826f), Modifier.testTag("payroll-settlement-unavailable"), color = MaterialTheme.colorScheme.error)
            } else {
                Text(payLabel(d.currentPayment.status), Modifier.testTag("payroll-payment-status"), style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.SemiBold, color = if (d.currentPayment.status == "paid") MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface)
                PayrollMoneyRow(inlineText(R.string.inline_paid_4e7cda9d), payrollMoney(d.currentPayment.paidCents!!))
                PayrollMoneyRow(inlineText(R.string.inline_outstanding_579e44d1), payrollMoney(d.currentPayment.outstandingCents!!), strong = true)
            }
            if (d.status == "draft") Notice(inlineText(R.string.inline_draft_amounts_have_not_been_approved_017b91a7))
            if (d.currentPayment.status == "not_payable") Notice(inlineText(R.string.inline_this_historical_or_draft_payroll_cannot_cu_915130cc))
            if (d.issueCodes.isNotEmpty()) Notice(inlineText(R.string.inline_the_service_returned_additional_payroll_ch_a6805fa2))
            if (d.sourceCurrent == false) Notice(inlineText(R.string.inline_source_evidence_changed_the_historical_pay_966e26fe))
        }
    }
}

/** Long translated labels retain space; monetary values align consistently and never ellipsize. */
@Composable internal fun PayrollMoneyRow(label: String, value: String, strong: Boolean = false) {
    val config = LocalConfiguration.current
    val amountStyle = if (strong) MaterialTheme.typography.titleMedium else MaterialTheme.typography.bodyMedium
    if (config.screenWidthDp < 360 || config.fontScale > 1.15f) {
        Column(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(label, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Text(value, Modifier.fillMaxWidth(), style = amountStyle, textAlign = TextAlign.End, fontWeight = if (strong) FontWeight.SemiBold else FontWeight.Medium)
        }
    } else Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.Top) {
        Text(label, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(value, Modifier.weight(1f), style = amountStyle, textAlign = TextAlign.End, fontWeight = if (strong) FontWeight.SemiBold else FontWeight.Medium)
    }
}

@Composable internal fun PayrollPaymentBreakdown(d: PayrollDetail) {
    DetailSection(inlineText(R.string.inline_payment_breakdown_d2bb9e0f)) {
        if (d.currentPayment.status != "unavailable") {
            PayrollMoneyRow(inlineText(R.string.inline_available_to_pay_de7b712a), payrollMoney(d.currentPayment.availableToPayCents!!))
            PayrollMoneyRow(inlineText(R.string.inline_bank_reserved_3c5d8289), payrollMoney(d.currentPayment.bankReservedCents!!))
        }
        KeyValue(inlineText(R.string.inline_observed_at_12c03959), payrollTime(d.currentPayment.observedAt, d.periodDetails.timezone))
        KeyValue(inlineText(R.string.inline_timezone_e60a103f), d.periodDetails.timezone)
    }
}
