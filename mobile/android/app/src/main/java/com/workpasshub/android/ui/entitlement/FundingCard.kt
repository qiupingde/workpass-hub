package com.workpasshub.android.ui.entitlement

import com.workpasshub.android.R
import com.workpasshub.android.i18n.inlineText

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.workpasshub.android.data.entitlement.LeaveFunding
import com.workpasshub.android.ui.KeyValue
import com.workpasshub.android.ui.Notice

@Composable fun FundingCard(funding: LeaveFunding, saved: Boolean, onLot: ((String) -> Unit)? = null) {
    if (runCatching { funding.validate(saved = saved) }.isFailure) { Notice(entitlementLabel("invalid_response")); return }
    Card(Modifier.testTag("leave-funding")) { Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(if (saved) inlineText(R.string.inline_recorded_leave_deduction_d242b92f) else inlineText(R.string.inline_leave_balance_preview_not_reserved_8c7229e8), style = MaterialTheme.typography.titleMedium)
        KeyValue(inlineText(R.string.inline_leave_coverage_68b21dae), "${funding.coverageMinutes}" + inlineText(R.string.inline_minutes_9c197063))
        KeyValue(inlineText(R.string.inline_entitlement_required_8e954aa2), entitlementAmount(funding.requiredTicks, funding.unit, funding.ticksPerUnit), strong = true)
        if (!saved) {
            KeyValue(inlineText(R.string.inline_available_for_this_preview_8eab329e), entitlementAmount(funding.availableTicks, funding.unit, funding.ticksPerUnit))
            KeyValue(inlineText(R.string.inline_posted_available_80e08d02), entitlementAmount(funding.postedAvailableTicks, funding.unit, funding.ticksPerUnit))
            KeyValue(inlineText(R.string.inline_due_not_posted_176788d7), entitlementAmount(funding.accrualDueTicks, funding.unit, funding.ticksPerUnit))
        }
        Text(if (funding.unit == "day") inlineText(R.string.inline_leave_credit_is_counted_in_days_leave_cove_b0361917) else inlineText(R.string.inline_leave_credit_is_deducted_in_minutes_leave_88bef738), style = MaterialTheme.typography.bodySmall)
        funding.allocations.forEachIndexed { index, allocation ->
            HorizontalDivider()
            Text("${allocation.date} · ${entitlementAmount(allocation.ticks, funding.unit, funding.ticksPerUnit)}", Modifier.testTag("funding-allocation-$index"))
            Text("${allocation.validFrom} → ${allocation.expiresOn ?: inlineText(R.string.inline_no_expiry_4266891d)}", style = MaterialTheme.typography.bodySmall)
            if (allocation.lotId == null) Text(inlineText(R.string.inline_pending_accrual_period_no_saved_lot_yet_5b259f2e) + allocation.pendingAccrualPeriod.orEmpty())
            else if (onLot != null) TextButton(onClick = { onLot(allocation.lotId) }) { Text(inlineText(R.string.inline_read_lot_d648ad0e)) }
            else Text(inlineText(R.string.inline_posted_credit_6af9db71), style = MaterialTheme.typography.bodySmall)
        }
        funding.blockers.forEach { Notice(entitlementBlocker(it)) }
    } }
}
