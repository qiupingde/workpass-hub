package com.workpasshub.android.ui

import com.workpasshub.android.i18n.inlineText
import com.workpasshub.android.i18n.configuredText
import com.workpasshub.android.ui.payroll.PayrollDateDisplay

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.workpasshub.android.R
import java.time.DayOfWeek
import java.time.YearMonth
import java.time.format.TextStyle
import java.util.Locale

@Composable internal fun LeaveBalanceScreen(state: WorkPassState, model: WorkPassViewModel) {
    LazyColumn(contentPadding = PaddingValues(20.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        item { WorkspaceFeatureHeader(stringResource(R.string.leave_tab_balances), WorkspaceIcons.Credits, artwork = R.drawable.hr_leave_v16) }
        item { Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = { model.setLeaveYear(state.leaveYear - 1) }, enabled = !state.loading && state.leaveYear > 2000) { Text("‹") }
            Text("${stringResource(R.string.leave_balance_year)} · ${state.leaveYear}", fontWeight = FontWeight.SemiBold)
            TextButton(onClick = { model.setLeaveYear(state.leaveYear + 1) }, enabled = !state.loading && state.leaveYear < 2199) { Text("›") }
        } }
        if (state.leaveConfiguration?.managed == false) item { Notice(stringResource(R.string.leave_policy_unconfigured)) }
        if (state.leaveBalances?.items.isNullOrEmpty() && state.leaveBalances?.fundingAccounts.isNullOrEmpty() && !state.loading) item { WorkspaceEmptyCard(stringResource(R.string.leave_balance_empty), artwork = null, icon = WorkspaceIcons.Credits) }
        items(state.leaveBalances?.fundingAccounts ?: emptyList(), key = { "funding-" + it.id }) { account ->
            Card(Modifier.testTag("leave-funding-${account.id}")) { Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                WorkspaceSectionHeading(configuredText(account.policyName, account.policyNameTranslations), WorkspaceIcons.Credits)
                SummaryAmount(inlineText(R.string.inline_current_entitlement_available_11228229), com.workpasshub.android.ui.entitlement.entitlementAmount(account.availableTicks, account.unit, account.ticksPerUnit))
                Text(if (account.unit == "day") inlineText(R.string.inline_this_leave_credit_is_counted_in_days_witho_b55e1418) else inlineText(R.string.inline_this_leave_credit_is_counted_in_minutes_b1cd61a2), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                TextButton(onClick = { model.openEntitlements(); model.entitlementController.account(account.id) }, enabled = !state.loading && !state.busy) { Text(inlineText(R.string.inline_read_lots_and_ledger_c6821b77)) }
            } }
        }
        items(state.leaveBalances?.items ?: emptyList(), key = { it.policyKey }) { balance ->
            var ledgerOpen by remember(balance.policyKey) { mutableStateOf(false) }
            Card(Modifier.testTag("leave-balance-${balance.policyId}")) { Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                WorkspaceSectionHeading(configuredText(balance.policyName, balance.policyNameTranslations), WorkspaceIcons.Leave)
                if (balance.quotaMode == "unlimited") SummaryAmount(stringResource(R.string.leave_balance_available), stringResource(R.string.leave_unlimited_quota))
                else if (balance.calculationMode == "roster") SummaryAmount(stringResource(R.string.leave_balance_available), stringResource(R.string.leave_duration_minutes, balance.availableMinutes))
                else SummaryAmount(stringResource(R.string.leave_balance_available), stringResource(R.string.leave_duration_minutes, balance.availableMinutes), stringResource(R.string.leave_day_conversion, balance.dailyMinutes))
                HorizontalDivider()
                KeyValue(stringResource(leavePendingLabelId(balance.quotaMode)), stringResource(R.string.leave_duration_minutes, balance.reservedMinutes))
                KeyValue(stringResource(R.string.leave_balance_used), stringResource(R.string.leave_duration_minutes, balance.usedMinutes))
                if (balance.quotaMode != "unlimited") DetailSection(inlineText(R.string.inline_balance_breakdown_c42b57b5)) {
                    listOf(
                        R.string.leave_balance_grant to balance.grantedMinutes,
                        R.string.leave_balance_accrued to balance.accruedMinutes,
                        R.string.leave_balance_adjusted to balance.adjustedMinutes,
                        R.string.leave_balance_due to balance.accrualDueMinutes,
                    ).forEach { (label, minutes) -> KeyValue(stringResource(label), stringResource(R.string.leave_duration_minutes, minutes)) }
                }
                if (balance.accrualDueMinutes != 0) Text(stringResource(R.string.leave_balance_due_note), style = MaterialTheme.typography.bodySmall)
                if (balance.ledger.isNotEmpty()) {
                    TextButton(onClick = { ledgerOpen = !ledgerOpen }) { Text(stringResource(R.string.leave_balance_ledger)) }
                    if (ledgerOpen) balance.ledger.forEach { entry ->
                        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Text(stringResource(R.string.leave_duration_minutes, entry.minutes), fontWeight = FontWeight.Medium)
                            Text(entry.reason, style = MaterialTheme.typography.bodySmall)
                        }
                    }
                }
            } }
        }
        if (state.leaveBalances?.items?.any { it.quotaMode == "unlimited" } == true) item { Notice(stringResource(R.string.leave_unlimited_usage_note)) }
        if (state.leaveBalances?.items?.any { it.quotaMode != "unlimited" } == true || !state.leaveBalances?.fundingAccounts.isNullOrEmpty()) item {
            Notice(stringResource(leaveLimitedQuotaNoteId(state.leaveBalances?.items?.any { it.quotaMode == "unlimited" } == true)))
        }
    }
}

@Composable internal fun LeaveCalendarScreen(state: WorkPassState, model: WorkPassViewModel) {
    val month = YearMonth.parse(state.leaveCalendarMonth)
    val locale = LocalConfiguration.current.locales[0] ?: Locale.getDefault()
    val calendarItems = state.leaveCalendar?.items.orEmpty().filter { state.leaveCalendarStatus.isBlank() || it.status == state.leaveCalendarStatus }
    val selected = calendarItems.filter { it.covers(state.leaveCalendarDate) }
    val offset = month.atDay(1).dayOfWeek.value - 1
    val cells = (List<Int?>(offset) { null } + (1..month.lengthOfMonth()).toList()).let { it + List((7 - it.size % 7) % 7) { null } }
    LazyColumn(Modifier.testTag("leave-calendar-list"), contentPadding = PaddingValues(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item { WorkspaceSectionHeading(stringResource(R.string.leave_tab_calendar), WorkspaceIcons.Team, WorkspaceAccent.SLATE) }
        item { MonthSelector(state.leaveCalendarMonth, model::setLeaveCalendarMonth, !state.loading && !state.busy, PayrollDateDisplay.month(state.leaveCalendarMonth) ?: state.leaveCalendarMonth) }
        item { Notice(stringResource(R.string.leave_calendar_privacy)) }
        item { Text(stringResource(R.string.leave_type), style = MaterialTheme.typography.labelLarge) }
        item { Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf("", "annual", "sick", "unpaid", "other").forEach { type -> FilterChip(state.leaveCalendarType == type, { model.setLeaveCalendarType(type) }, enabled = !state.loading && !state.busy, modifier = Modifier.testTag("leave-calendar-type-${type.ifEmpty { "all" }}"), label = { Text(if (type.isEmpty()) stringResource(R.string.leave_calendar_all_types) else leaveTypeLabel(type)) }) }
        } }
        if (state.leaveCalendarType.isNotEmpty()) item { Notice(stringResource(R.string.leave_calendar_filtered_privacy)) }
        val teams = state.leaveCalendar?.teams.orEmpty()
        if (teams.isNotEmpty() || state.leaveCalendarTeamId.isNotEmpty()) {
            item { Text(stringResource(R.string.leave_calendar_team), style = MaterialTheme.typography.labelLarge) }
            item { Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                FilterChip(state.leaveCalendarTeamId.isEmpty(), { model.setLeaveCalendarTeam("") }, enabled = !state.loading && !state.busy, modifier = Modifier.testTag("leave-calendar-team-all"), label = { Text(stringResource(R.string.leave_calendar_all_teams)) })
                teams.forEach { team -> FilterChip(state.leaveCalendarTeamId == team.id, { model.setLeaveCalendarTeam(team.id) }, enabled = !state.loading && !state.busy, modifier = Modifier.testTag("leave-calendar-team-${team.id}"), label = { Text(configuredText(team.name, team.nameTranslations)) }) }
            } }
        }
        if (state.leaveCalendarTeamId.isNotEmpty()) item { Notice(stringResource(R.string.leave_calendar_team_dates)) }
        item { Text(stringResource(R.string.leave_calendar_status), style = MaterialTheme.typography.labelLarge) }
        item { Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf("", "approved", "pending").forEach { status -> FilterChip(state.leaveCalendarStatus == status, { model.setLeaveCalendarStatus(status) }, label = { Text(statusLabel(status)) }) }
        } }
        item { Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(Modifier.fillMaxWidth()) { DayOfWeek.entries.forEach { day ->
                Box(Modifier.weight(1f), contentAlignment = Alignment.Center) { Text(day.getDisplayName(TextStyle.SHORT, locale), style = MaterialTheme.typography.labelSmall) }
            } }
            cells.chunked(7).forEach { week -> Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                week.forEach { day ->
                    if (day == null) Spacer(Modifier.weight(1f).height(52.dp))
                    else {
                        val date = month.atDay(day).toString()
                        val count = calendarItems.count { it.covers(date) }
                        val description = stringResource(R.string.leave_calendar_day, PayrollDateDisplay.date(date) ?: date, count)
                        FilledTonalButton(onClick = { model.selectLeaveCalendarDate(date) }, contentPadding = PaddingValues(0.dp), shape = MaterialTheme.shapes.small,
                            colors = if (date == state.leaveCalendarDate) ButtonDefaults.filledTonalButtonColors(containerColor = MaterialTheme.colorScheme.primary, contentColor = MaterialTheme.colorScheme.onPrimary) else ButtonDefaults.filledTonalButtonColors(containerColor = if (count > 0) MaterialTheme.colorScheme.primaryContainer else Color.Transparent, contentColor = MaterialTheme.colorScheme.onSurface),
                            modifier = Modifier.weight(1f).height(52.dp).testTag("leave-date-$date").semantics { contentDescription = description }) {
                            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                                Text(day.toString())
                                if (count > 0) Text("• $count", style = MaterialTheme.typography.labelSmall)
                            }
                        }
                    }
                }
            } }
        } }
        item { Text(stringResource(R.string.leave_calendar_selected, PayrollDateDisplay.date(state.leaveCalendarDate) ?: state.leaveCalendarDate), style = MaterialTheme.typography.titleSmall) }
        if (selected.isEmpty() && !state.loading) item { WorkspaceEmptyCard(stringResource(R.string.leave_calendar_empty), artwork = null, icon = WorkspaceIcons.Leave) }
        items(selected, key = { it.id }) { entry -> Card(Modifier.testTag("leave-calendar-${entry.id}")) { Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            WorkspaceSectionHeading(entry.personName, WorkspaceIcons.Team, WorkspaceAccent.SLATE)
            Text(entry.policyName?.let { configuredText(it, entry.policyNameTranslations) } ?: entry.leaveType?.let { leaveTypeLabel(it) } ?: stringResource(R.string.leave_on_leave))
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) { Text(leaveUnitLabel(entry.unit ?: "day")); StatusBadge(entry.status) }
            if (entry.calculationMode == "roster") {
                if (!entry.masked && entry.teamVisibleDates == null) entry.segments.filter { it.date == state.leaveCalendarDate }.takeIf { it.isNotEmpty() }?.let { RosterLeaveDetails(it) }
            }
            else entry.segments.filter { it.date == state.leaveCalendarDate }.forEach { segment ->
                Text("${minuteClock(segment.startMinute)}–${minuteClock(segment.endMinute)} · ${stringResource(R.string.leave_duration_minutes, segment.chargeMinutes)}", style = MaterialTheme.typography.bodySmall)
            }
        } } }
    }
}
