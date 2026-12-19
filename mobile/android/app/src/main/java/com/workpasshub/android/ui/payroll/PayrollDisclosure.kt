package com.workpasshub.android.ui.payroll

import com.workpasshub.android.R
import com.workpasshub.android.i18n.inlineText

import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import com.workpasshub.android.data.payroll.PayrollSessionIdentity

/** UI-only identity: contains no amount or source payload and is never persisted. */
internal data class PayrollDisclosureKey(
    val identity: PayrollSessionIdentity,
    val readScope: String,
    val payrollId: String,
    val calculationId: String?,
    val calculationRevision: Int?,
    val publicationId: String?,
    val publicationContentVersion: Int?,
    val legacyVersion: Int?,
)

internal fun payrollDisclosureKey(state: PayrollSettlementState): PayrollDisclosureKey? {
    val detail = state.detail ?: return null
    if (state.loading || state.error != null || detail.id != state.payrollId) return null
    return PayrollDisclosureKey(state.identity, state.scope, detail.id, detail.calculationId,
        detail.calculationRevision, detail.publication?.id, detail.publication?.contentVersion,
        detail.version.takeIf { detail.mode == "legacy_manual" })
}

@Composable internal fun PayrollDisclosure(
    state: PayrollSettlementState,
    id: String,
    show: String,
    hide: String,
    content: @Composable () -> Unit,
) {
    val key = payrollDisclosureKey(state)
    var expanded by remember(key, id) { mutableStateOf(false) }
    val description = if (expanded) inlineText(R.string.inline_expanded_9a57ad33) else inlineText(R.string.inline_collapsed_3e0e099d)
    Column {
        TextButton(onClick = { expanded = !expanded }, enabled = key != null,
            modifier = Modifier.testTag("payroll-disclosure-$id").semantics { stateDescription = description }) {
            Text(if (expanded) hide else show)
        }
        if (expanded && key != null) content()
    }
}
