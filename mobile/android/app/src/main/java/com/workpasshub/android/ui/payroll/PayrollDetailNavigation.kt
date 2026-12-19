package com.workpasshub.android.ui.payroll

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.workpasshub.android.R
import com.workpasshub.android.data.payroll.PayrollDetail
import com.workpasshub.android.i18n.inlineText

@OptIn(ExperimentalLayoutApi::class)
@Composable internal fun PayrollDetailNavigation(detail: PayrollDetail, selected: PayrollTab, loading: Boolean, select: (PayrollTab) -> Unit) {
    val primary = listOf(PayrollTab.SUMMARY, PayrollTab.LINES, PayrollTab.PAYMENTS)
    val allowed = PayrollTab.entries.filter { it !in listOf(PayrollTab.SOURCES, PayrollTab.PROVENANCE, PayrollTab.SLICES) || detail.canReadSources }
        .filter { it != PayrollTab.PAYMENTS || detail.currentPayment.canOpenPaymentRecords }
        .filter { it !in listOf(PayrollTab.ROUNDING, PayrollTab.DEFERRED) || detail.windowPeriod?.kind == "regular_window" }
    var more by remember(detail.id) { mutableStateOf(false) }
    if (more) AlertDialog(onDismissRequest = { more = false }, title = { Text(inlineText(R.string.inline_show_calculation_details_32e59809)) },
        text = { Column(Modifier.heightIn(max = 420.dp).verticalScroll(rememberScrollState())) {
            allowed.filter { it !in primary }.forEach { tab -> TextButton(onClick = { more = false; select(tab) }, enabled = !loading,
                modifier = Modifier.fillMaxWidth().testTag("payroll-tab-${tab.name.lowercase()}")) { Text(payTab(tab), Modifier.fillMaxWidth()) } }
        } }, confirmButton = { TextButton(onClick = { more = false }) { Text(inlineText(R.string.inline_cancel_998b9c48)) } })
    Column {
        FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            primary.filter { it in allowed }.forEach { tab -> FilterChip(selected = selected == tab, onClick = { select(tab) }, enabled = !loading,
                label = { Text(if (tab == PayrollTab.LINES) inlineText(R.string.inline_pay_composition_7089b779) else payTab(tab)) }, modifier = Modifier.testTag("payroll-tab-${tab.name.lowercase()}")) }
        }
        OutlinedButton(onClick = { more = true }, enabled = !loading, modifier = Modifier.fillMaxWidth().testTag("payroll-more")) {
            Text(if (selected in primary) inlineText(R.string.inline_show_calculation_details_32e59809) else payTab(selected))
        }
    }
}
