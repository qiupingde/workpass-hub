package com.workpasshub.android.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.workpasshub.android.R
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive

@Composable internal fun InboxScreen(state: WorkPassState, model: WorkPassViewModel) {
    BackHandler(enabled = !state.busy) { model.navigate(Destination.HOME) }
    LazyColumn(contentPadding = PaddingValues(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item { Text(stringResource(R.string.inbox), style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold) }
        item { Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf("all" to R.string.all_statuses, "unread" to R.string.inbox_unread, "important" to R.string.inbox_important).forEach { (value, label) ->
                FilterChip(state.inboxFilter == value, { model.setInboxFilter(value) }, enabled = !state.busy && !state.loading, label = { Text(stringResource(label)) })
            }
        } }
        item { Text(stringResource(R.string.inbox_note), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
        if (state.inboxPage.reassignmentReviewerTruncated) item { ReassignmentTruncationWarning(true, !state.busy && !state.loading) { model.openLeaves("review") } }
        if (state.inboxPage.reassignmentOwnerTruncated) item { ReassignmentTruncationWarning(false, !state.busy && !state.loading) { model.openLeaves("mine") } }
        if (state.inboxPage.items.isEmpty() && !state.loading) item { WorkspaceEmptyCard(stringResource(R.string.inbox_empty), stringResource(R.string.empty_filter_hint)) }
        items(state.inboxPage.items, key = { it.id }) { item -> Card(Modifier.testTag("inbox-${item.id}")) { Column(Modifier.fillMaxWidth().padding(18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Text(stringResource(when (item.kind) { "expiry" -> R.string.inbox_expiry; "time" -> R.string.inbox_time; "payroll" -> R.string.inbox_payroll; "leave" -> R.string.leave_title; "profile" -> R.string.contact_title; else -> R.string.inbox_task }), style = MaterialTheme.typography.titleMedium, fontWeight = if (item.readAt == null) FontWeight.Bold else FontWeight.Normal)
                if (item.severity == "important") Text(stringResource(R.string.inbox_important), color = MaterialTheme.colorScheme.error)
            }
            item.data["name"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }?.let { Text(it) }
            item.data["date"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }?.let { date ->
                InboxDate(item.kind, item.sourceType, date, Modifier.testTag("inbox-date-${item.id}"))
            }
            if (item.sourceType == "leave_evidence") Text(stringResource(R.string.leave_evidence_reminder))
            else if (item.sourceType == "leave_reassignment") Text(stringResource(R.string.leave_reassigned_title))
            else if (item.sourceType == "leave_reassignment_owner") Text(stringResource(R.string.leave_reassignment_history))
            else if (item.sourceType == "leave_revocation") {
                Text(stringResource(R.string.leave_revocation_notice))
                item.data["status"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }?.let { StatusBadge(it) }
            }
            else item.data["status"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }?.let { StatusBadge(it) }
            if (item.createdAt > 0) {
                InboxTimestamp(item.createdAt, state.boot?.company?.timezone, Modifier.testTag("inbox-timestamp-${item.id}"))
            }
            if (item.kind == "leave" && item.sourceType == "leave_revocation" && item.sourceId.isNotBlank() && item.sourceId.length <= 100) {
                TextButton(onClick = { model.entitlementController.revocation(item.sourceId) }, enabled = !state.busy && !state.loading) { Text(stringResource(R.string.leave_open)) }
            }
            if (item.kind == "leave" && item.sourceType == "leave_evidence" && item.sourceId.isNotBlank() && item.sourceId.length <= 100 && state.boot?.membership?.personId != null) {
                TextButton(onClick = { model.openLeaves("mine", requestId = item.sourceId) }, enabled = !state.busy) { Text(stringResource(R.string.leave_open)) }
            }
            if (item.kind == "leave" && item.sourceType == "leave_reassignment" && item.sourceId.isNotBlank() && item.sourceId.length <= 100) {
                TextButton(onClick = { model.openLeaves("review", requestId = item.sourceId) }, enabled = !state.busy && !state.loading, modifier = Modifier.testTag("inbox-reassignment-${item.id}")) { Text(stringResource(R.string.leave_open)) }
            }
            if (item.kind == "leave" && item.sourceType == "leave_reassignment_owner" && item.sourceId.isNotBlank() && item.sourceId.length <= 100 && state.boot?.membership?.personId != null) {
                TextButton(onClick = { model.openLeaves("mine", requestId = item.sourceId) }, enabled = !state.busy && !state.loading, modifier = Modifier.testTag("inbox-reassignment-owner-${item.id}")) { Text(stringResource(R.string.leave_open)) }
            }
            if (item.kind == "leave" && item.sourceType == "leave" && item.sourceId.isNotBlank() && item.sourceId.length <= 100) leaveInboxScope(item.data["status"]?.jsonPrimitive?.contentOrNull,
                state.leaveConfiguration?.canReview, state.leavePage.canReview, state.boot?.membership?.personId != null)?.let { scope ->
                TextButton(onClick = { model.openLeaves(scope, requestId = item.sourceId) }, enabled = !state.busy) { Text(stringResource(R.string.leave_open)) }
            }
            if (item.kind == "time" && item.sourceType == "timesheet" && item.sourceId.isNotBlank() && item.sourceId.length <= 100 && state.boot?.capabilities?.canReadTime == true) {
                TextButton(onClick = { model.openInboxTimesheet(item.id) }, enabled = !state.busy && !state.loading, modifier = Modifier.testTag("inbox-time-${item.id}")) { Text(stringResource(R.string.time)) }
            }
            if (item.kind == "profile" && item.sourceType == "profile_result" && item.sourceId.isNotBlank() && item.sourceId.length <= 100 && state.boot?.membership?.personId != null) {
                TextButton(onClick = { model.openInboxContact(item.id) }, enabled = !state.busy && !state.loading, modifier = Modifier.testTag("inbox-profile-${item.id}")) { Text(stringResource(R.string.contact_title)) }
            }
            val period = (item.data["period"] as? kotlinx.serialization.json.JsonPrimitive)?.contentOrNull
            if (item.kind == "payroll" && item.sourceType == "payroll_window" && item.sourceId.isNotBlank() && item.sourceId.length <= 100 &&
                "finance.read" in state.boot?.permissions.orEmpty() && period != null && runCatching { java.time.YearMonth.parse(period).toString() == period }.getOrDefault(false)) {
                TextButton(onClick = { model.openInboxPayroll(item.id) }, enabled = !state.busy && !state.loading, modifier = Modifier.testTag("inbox-payroll-${item.id}")) { Text(stringResource(R.string.view_payroll)) }
            }
            if (item.readAt == null) OutlinedButton(onClick = { model.markRead(item.id) }, enabled = !state.busy, modifier = Modifier.testTag("inbox-mark-read-${item.id}")) { Text(stringResource(R.string.inbox_mark_read)) }
            else Text(stringResource(R.string.inbox_read), style = MaterialTheme.typography.labelMedium)
        } } }
        item { PageFooter(state.inboxPage.items.size, state.inboxPage.total, state.loading, model::loadMore) }
    }
}

@Composable internal fun ReassignmentTruncationWarning(reviewer: Boolean, enabled: Boolean, open: () -> Unit) {
    val suffix = if (reviewer) "reviewer" else "owner"
    Column {
        Text(stringResource(if (reviewer) R.string.inbox_reassignment_reviewer_truncated else R.string.inbox_reassignment_owner_truncated), modifier = Modifier.testTag("inbox-$suffix-truncated"))
        TextButton(onClick = open, enabled = enabled, modifier = Modifier.testTag("inbox-$suffix-truncated-open")) { Text(stringResource(R.string.leave_open)) }
    }
}
