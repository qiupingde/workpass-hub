package com.workpasshub.android.ui

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.workpasshub.android.R
import com.workpasshub.android.data.LeaveRequest
import com.workpasshub.android.data.ReassignmentOwnerHistory
import com.workpasshub.android.i18n.AppLanguageRuntime
import com.workpasshub.android.ui.payroll.PayrollDateDisplay
import kotlinx.coroutines.CancellationException

/** Test-gated candidate; history stays memory-only and is rebound to the signed-in session. */
@Composable internal fun ReassignmentOwnerHistory(row: LeaveRequest, timezone: String, companyId: String, model: WorkPassViewModel) {
    val ticket = model.leaveAttachmentTicket()
    val identity = model.leaveHistoryIdentity() ?: return
    var open by remember(companyId, row.id, row.version, ticket, identity) { mutableStateOf(false) }
    var revision by remember(companyId, row.id, row.version, ticket, identity) { mutableIntStateOf(0) }
    var data by remember(companyId, row.id, row.version, ticket, identity) { mutableStateOf<ReassignmentOwnerHistory?>(null) }
    var failed by remember(companyId, row.id, row.version, ticket, identity) { mutableStateOf(false) }
    var loading by remember(companyId, row.id, row.version, ticket, identity) { mutableStateOf(false) }
    LaunchedEffect(open, revision, companyId, row.id, row.version, ticket, identity) {
        data = null; failed = false
        if (open) {
            loading = true
            try { data = model.reassignmentOwnerHistory(ticket, companyId, row.id) }
            catch (e: CancellationException) { throw e }
            catch (_: Exception) { failed = true }
            finally { loading = false }
        }
    }
    TextButton(onClick = { open = !open }, modifier = Modifier.testTag("reassignment-owner-history-${row.id}")) { Text(stringResource(R.string.leave_reassignment_history)) }
    if (open) {
        if (loading) LinearProgressIndicator(Modifier.fillMaxWidth())
        if (failed) {
            Text(stringResource(R.string.request_failed))
            TextButton(onClick = { revision++ }, modifier = Modifier.testTag("reassignment-owner-retry-${row.id}")) { Text(stringResource(R.string.refresh)) }
        }
        data?.let { history ->
            if (history.items.isEmpty()) Text(stringResource(R.string.leave_history_empty))
            history.items.forEach { item ->
                Column(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(stringResource(R.string.leave_stage, item.step, row.stepCount ?: item.step))
                    Text("${item.fromName} → ${item.toName}")
                    Text(stringResource(R.string.leave_reassignment_actor, item.actorName ?: stringResource(R.string.leave_reassignment_actor_unknown)))
                    Text(stringResource(R.string.leave_reassignment_reason, item.reason))
                    Text(PayrollDateDisplay.instant(item.createdAt, timezone, languageTag = AppLanguageRuntime.currentTag()) ?: stringResource(R.string.inline_not_provided_d03268a3), style = MaterialTheme.typography.bodySmall)
                }
            }
        }
    }
}
