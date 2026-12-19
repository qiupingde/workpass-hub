package com.workpasshub.android.ui.payroll

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.workpasshub.android.R
import com.workpasshub.android.data.payroll.PayrollDetail
import com.workpasshub.android.i18n.inlineText

@Composable internal fun PublishedFinancialCard(d: PayrollDetail) {
    if (d.projection != "employee") return
    Card(Modifier.fillMaxWidth().testTag("published-financial-snapshot")) {
        Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(inlineText(R.string.financial_snapshot_title), style = MaterialTheme.typography.titleMedium)
            val snap = d.publishedFinancialSnapshot
            if (snap == null) {
                Text(inlineText(R.string.financial_snapshot_unavailable), Modifier.testTag("published-financial-unavailable"))
            } else {
                Text(inlineText(R.string.financial_snapshot_warning), style = MaterialTheme.typography.bodyMedium)
                Text(inlineText(R.string.financial_snapshot_asof) + " " + payrollTime(snap.asOf, d.periodDetails.timezone))
                PayrollMoneyRow(inlineText(R.string.financial_snapshot_target), payrollMoney(snap.targetNetCents))
                PayrollMoneyRow(inlineText(R.string.financial_snapshot_paid), payrollMoney(snap.paidCents))
                PayrollMoneyRow(inlineText(R.string.financial_snapshot_payable), payrollMoney(snap.payableCents))
                PayrollMoneyRow(inlineText(R.string.financial_snapshot_recoverable), payrollMoney(snap.recoverableCents))
                PayrollMoneyRow(inlineText(R.string.financial_snapshot_reserved), payrollMoney(snap.bankReservedCents))
                snap.sources.forEach { source ->
                    HorizontalDivider()
                    Text(inlineText(R.string.financial_snapshot_leave_correction), Modifier.testTag("published-leave-correction"), style = MaterialTheme.typography.titleSmall)
                    Text((if (source.signedDeltaCents > 0) "+" else "") + payrollMoney(source.signedDeltaCents))
                    Text(inlineText(R.string.inline_approved_at_c144ab8f) + " " + payrollTime(source.approvedAt, d.periodDetails.timezone))
                }
                Text(inlineText(R.string.financial_snapshot_records), style = MaterialTheme.typography.titleSmall)
                if (snap.payments.isEmpty()) Text(inlineText(R.string.inline_no_records_are_available_in_this_section_00760cec))
                snap.payments.forEach { payment ->
                    HorizontalDivider()
                    Text(inlineText(if (payment.kind == "payroll_payment") R.string.financial_snapshot_payment else R.string.financial_snapshot_reversal))
                    Text((PayrollDateDisplay.date(payment.paidOn) ?: "—") + " · " + inlineText(if (payment.status == "posted") R.string.financial_snapshot_posted else R.string.financial_snapshot_reversed))
                    Text(payrollMoney(payment.amountCents))
                }
            }
        }
    }
}
