package com.workpasshub.android.ui

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import com.workpasshub.android.R

@Composable
internal fun ClaimDraftWithdrawalControls(
    claimId: String, locked: Boolean, loading: Boolean, recoveryUnavailable: Boolean,
    unlinkedCount: Int, staged: Boolean, reason: String, onReason: (String) -> Unit, onWithdraw: (String) -> Unit,
) {
    var confirming by remember(claimId) { mutableStateOf(false) }
    val allowed = canWithdrawClaimDraft(true, locked, loading, recoveryUnavailable, unlinkedCount, staged, false, reason)
    OutlinedTextField(reason, { onReason(it.take(500)) }, label = { Text(stringResource(R.string.claim_withdraw_draft_reason)) }, enabled = !locked, modifier = Modifier.fillMaxWidth().testTag("claim-withdraw-draft-reason"))
    OutlinedButton(enabled = allowed, onClick = { confirming = true }, modifier = Modifier.testTag("claim-withdraw-draft")) { Text(stringResource(R.string.claim_withdraw_draft)) }
    if (confirming) AlertDialog(
        onDismissRequest = { if (!locked) confirming = false },
        title = { Text(stringResource(R.string.claim_withdraw_draft)) },
        text = { Text(stringResource(R.string.claim_withdraw_draft_confirm)) },
        confirmButton = { TextButton(enabled = allowed, onClick = {
            confirming = false
            onWithdraw(reason.trim())
        }, modifier = Modifier.testTag("claim-confirm-withdraw-draft")) { Text(stringResource(R.string.claim_withdraw_draft)) } },
        dismissButton = { TextButton(enabled = !locked, onClick = { confirming = false }) { Text(stringResource(R.string.cancel)) } },
    )
}
