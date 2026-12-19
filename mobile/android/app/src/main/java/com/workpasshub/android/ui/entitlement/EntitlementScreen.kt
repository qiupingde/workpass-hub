package com.workpasshub.android.ui.entitlement

import com.workpasshub.android.R
import com.workpasshub.android.i18n.inlineText
import com.workpasshub.android.i18n.configuredText
import com.workpasshub.android.ui.payroll.PayrollDateDisplay

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.workpasshub.android.data.*
import com.workpasshub.android.data.entitlement.*
import com.workpasshub.android.ui.*
import kotlinx.serialization.json.*

@OptIn(ExperimentalMaterial3Api::class)
@Composable fun EntitlementScreen(model: WorkPassViewModel) {
    val controller = model.entitlementController
    val state by controller.state.collectAsStateWithLifecycle()
    val s = state ?: return
    var action by remember(s.identity, s.view, s.revocation?.version, s.leave?.version) { mutableStateOf<String?>(null) }
    BackHandler { controller.clear(); model.refresh() }
    Scaffold(topBar = { TopAppBar(title = { Column { Text(inlineText(R.string.inline_entitlements_and_leave_revocations_885d62ed)); Text(s.companyName, style = MaterialTheme.typography.labelSmall) } }, navigationIcon = {
        IconButton(onClick = { controller.clear(); model.refresh() }, modifier = Modifier.testTag("entitlement-back")) { Icon(Icons.AutoMirrored.Filled.ArrowBack, inlineText(R.string.inline_back_5db5cac5)) }
    }) }) { padding ->
        LazyColumn(Modifier.padding(padding).fillMaxSize().testTag("entitlement-screen"), contentPadding = PaddingValues(20.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            item { Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = { controller.accounts() }, enabled = !s.loading, modifier = Modifier.testTag("entitlement-accounts")) { Text(inlineText(R.string.inline_my_entitlements_a86733e6)) }
                OutlinedButton(onClick = { controller.revocations("mine") }, enabled = !s.loading, modifier = Modifier.testTag("entitlement-revocations-mine")) { Text(inlineText(R.string.inline_my_revocations_5190ecd4)) }
                if (s.configuration?.canReviewRevocations == true) OutlinedButton(onClick = { controller.revocations("review") }, enabled = !s.loading, modifier = Modifier.testTag("entitlement-revocations-review")) { Text(inlineText(R.string.inline_review_revocations_381030f8)) }
                OutlinedButton(onClick = controller::refresh, enabled = !s.loading, modifier = Modifier.testTag("entitlement-refresh")) { Text(inlineText(R.string.inline_refresh_cba212b1)) }
            } }
            if (s.loading) item { LinearProgressIndicator(Modifier.fillMaxWidth()) }
            s.error?.let { item { Notice(entitlementLabel(it)) } }
            s.message?.let { item { Notice(entitlementLabel(it)) } }
            if (s.pending != null) item {
                EntitlementCard {
                    Text(inlineText(R.string.inline_check_the_previous_action_s_result_1316238c), style = MaterialTheme.typography.titleMedium)
                    Text(inlineText(R.string.inline_the_action_may_have_completed_before_the_c_c21e03a5))
                    Button(onClick = controller::recover, enabled = !s.loading, modifier = Modifier.testTag("entitlement-recover")) { Text(inlineText(R.string.inline_check_previous_result_640c538d)) }
                    if (s.receiptMissing) OutlinedButton(onClick = controller::retryOriginal, enabled = !s.loading, modifier = Modifier.testTag("entitlement-retry-original")) { Text(inlineText(R.string.inline_retry_with_the_same_details_121d0778)) }
                }
            }
            when (s.view) {
                EntitlementView.ACCOUNTS -> {
                    if (s.configuration?.personId == null && !s.loading && s.error == null) item { Notice(inlineText(R.string.inline_this_account_is_not_linked_to_an_employee_d7476806)) }
                    if (s.configuration?.personId != null && s.accounts.items.isEmpty() && !s.loading && s.error == null) item { WorkspaceEmptyCard(inlineText(R.string.inline_no_entitlement_accounts_are_available_this_3088b4b4)) }
                    s.accounts.items.forEach { row -> item(key = row.id) { EntitlementCard {
                        AccountSummary(row)
                        OutlinedButton(onClick = { controller.account(row.id) }, enabled = !s.loading, modifier = Modifier.testTag("entitlement-account-${row.id}")) { Text(inlineText(R.string.inline_read_lots_and_ledger_c6821b77)) }
                    } } }
                    item { EntitlementPages(s.accounts, s.loading, controller::accounts) }
                }
                EntitlementView.ACCOUNT -> {
                    s.account?.let { row ->
                        item { EntitlementCard { AccountSummary(row)
                            if (row.canAccrue && s.configuration?.policies?.count { it.key == row.policyKey } == 1) OutlinedButton(onClick = controller::accrual, enabled = !s.loading && s.pending == null, modifier = Modifier.testTag("entitlement-accrual-preview")) { Text(inlineText(R.string.inline_preview_due_accrual_58188c76)) }
                        } }
                        item { Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            EntitlementAccountTab.entries.forEach { tab -> FilterChip(s.tab == tab, { controller.account(row.id, tab) }, enabled = !s.loading,
                                label = { Text(when (tab) { EntitlementAccountTab.LOTS -> inlineText(R.string.inline_lots_73a0984b); EntitlementAccountTab.LEDGER -> inlineText(R.string.inline_ledger_85946ad0); EntitlementAccountTab.CYCLES -> inlineText(R.string.inline_annual_cycles_6939b012) }) }, modifier = Modifier.testTag("entitlement-tab-${tab.name.lowercase()}")) }
                        } }
                        when (s.tab) {
                            EntitlementAccountTab.LOTS -> {
                                s.lots.items.forEach { lot -> item(key = lot.id) { EntitlementCard { LotSummary(lot)
                                    OutlinedButton(onClick = { controller.lot(lot.id) }, enabled = !s.loading, modifier = Modifier.testTag("entitlement-lot-${lot.id}")) { Text(inlineText(R.string.inline_read_this_lot_f525be67)) }
                                } } }
                                item { EntitlementPages(s.lots, s.loading) { controller.account(row.id, s.tab, it) } }
                            }
                            EntitlementAccountTab.LEDGER -> {
                                s.events.items.forEach { event -> item(key = event.id) { EntitlementCard {
                                    Text(entitlementLabel(event.kind), style = MaterialTheme.typography.titleMedium)
                                    if (event.description.isNotBlank() && event.description != event.kind) Text(event.description)
                                    Text(entitlementTime(event.createdAt, s.configuration?.timezone ?: "Asia/Singapore")); Text(event.id, style = MaterialTheme.typography.bodySmall)
                                    listOf(inlineText(R.string.inline_posted_3ec923c5) to event.grantedDelta, inlineText(R.string.inline_reserved_3deef93e) to event.reservedDelta, inlineText(R.string.inline_used_d0310968) to event.usedDelta, inlineText(R.string.inline_expired_03ec2644) to event.expiredDelta, inlineText(R.string.inline_reversed_7547b649) to event.revokedDelta, inlineText(R.string.inline_transferred_out_317d273d) to event.transferredOutDelta).filter { it.second != 0L }.forEach { (label, amount) -> KeyValue(label, entitlementAmount(amount, event.unit, event.ticksPerUnit)) }
                                    event.relatedEventId?.let { Text(inlineText(R.string.inline_related_event_3cb57537) + it, style = MaterialTheme.typography.bodySmall) }
                                    event.transferId?.let { Text(inlineText(R.string.inline_transfer_105f785c) + it, style = MaterialTheme.typography.bodySmall) }
                                    event.lotId?.let { id -> TextButton(onClick = { controller.lot(id) }, enabled = !s.loading) { Text(inlineText(R.string.inline_read_related_lot_ffd92fad)) } }
                                } } }
                                item { EntitlementPages(s.events, s.loading) { controller.account(row.id, s.tab, it) } }
                            }
                            EntitlementAccountTab.CYCLES -> {
                                s.cycles.items.forEach { cycle -> item(key = cycle.id) { CycleCard(cycle, row.unit, row.ticksPerUnit, s.configuration?.timezone ?: "Asia/Singapore") } }
                                item { EntitlementPages(s.cycles, s.loading) { controller.account(row.id, s.tab, it) } }
                            }
                        }
                    }
                }
                EntitlementView.LOT -> s.lot?.let { detail ->
                    item { EntitlementCard { Text(configuredText(detail.account.policyName, detail.account.policyNameTranslations), style = MaterialTheme.typography.titleLarge); LotSummary(detail.lot)
                        Text(inlineText(R.string.inline_frozen_policy_revision_d6ed6eeb) + detail.lot.policyRevision)
                        Text(inlineText(R.string.inline_source_75bf42c6) + detail.lot.source.label)
                        detail.lot.source.sourceCurrent?.let { Text(if (it) inlineText(R.string.inline_source_still_matches_saved_credit_is_uncha_46cab372) else inlineText(R.string.inline_source_changed_the_original_credit_history_e3624066)) }
                        detail.lot.source.verifiedRawPhMinutes?.let { Text(inlineText(R.string.inline_verified_ph_work_separate_from_entitlement_021d7aab) + "$it" + inlineText(R.string.inline_minutes_9c197063)) }
                        if (detail.lot.source.canOpenRecord && (detail.lot.source.requestId != null || detail.lot.source.calculationId != null)) OutlinedButton(onClick = controller::openSource, enabled = !s.loading, modifier = Modifier.testTag("entitlement-source")) { Text(inlineText(R.string.inline_read_authorized_source_98bbb59b)) }
                        if (s.configuration?.canManage == true) detail.applicabilityBasis?.let { Text(it) }
                        detail.lot.parentLotId?.let { parent -> TextButton(onClick = { controller.lot(parent) }, enabled = !s.loading) { Text(inlineText(R.string.inline_read_original_lot_45512ba1)) } }
                        TextButton(onClick = { controller.account(detail.account.id) }, enabled = !s.loading) { Text(inlineText(R.string.inline_back_to_account_427824e2)) }
                    } }
                    detail.cycle?.let { cycle -> item { CycleCard(cycle, detail.account.unit, detail.account.ticksPerUnit, s.configuration?.timezone ?: "Asia/Singapore") } }
                }
                EntitlementView.REVOCATIONS -> {
                    if (s.revocations.items.isEmpty() && !s.loading && s.error == null) item { WorkspaceEmptyCard(inlineText(R.string.inline_no_revocation_requests_in_this_scope_fb623fff)) }
                    s.revocations.items.forEach { row -> item(key = row.id) { EntitlementCard {
                        Text(row.personName, style = MaterialTheme.typography.titleMedium); Text(revocationDateRange(row.leaveStartOn, row.leaveEndOn)); Text(entitlementLabel(row.status))
                        TextButton(onClick = { controller.revocation(row.id) }, enabled = !s.loading, modifier = Modifier.testTag("entitlement-revocation-${row.id}")) { Text(inlineText(R.string.inline_read_revocation_c77d7450)) }
                    } } }
                    item { EntitlementPages(s.revocations, s.loading) { controller.revocations(s.scope, it) } }
                }
                EntitlementView.REVOCATION -> s.revocation?.let { row -> item { EntitlementCard {
                    Text(row.personName, style = MaterialTheme.typography.titleLarge); Text(revocationDateRange(row.leaveStartOn, row.leaveEndOn)); Text(entitlementLabel(row.status), Modifier.testTag("entitlement-revocation-status")); Text(row.reason)
                    if (row.calculationMode == "roster") row.segments?.let { RosterLeaveDetails(it) }
                    Text(PayrollDateDisplay.instant(row.requestedAt, s.configuration?.timezone ?: "Asia/Singapore") ?: entitlementTime(row.requestedAt, s.configuration?.timezone ?: "Asia/Singapore"))
                    if (row.status == "pending" && row.quotaMode != "unlimited") Notice(inlineText(R.string.inline_a_pending_revocation_does_not_cancel_appro_f282c65a))
                    row.coverageMinutes?.let { KeyValue(inlineText(R.string.inline_leave_coverage_68b21dae), "$it" + inlineText(R.string.inline_minutes_9c197063)) }
                    if (row.quotaMode == "unlimited") Notice(stringResource(unlimitedRevocationNoteId(row.status)))
                    else {
                        if (row.refund == null) Text(inlineText(R.string.inline_refund_quantity_is_not_provided_it_is_not_743f937e))
                        else KeyValue(if (row.status == "approved") inlineText(R.string.inline_recorded_refund_f308845f) else inlineText(R.string.inline_refund_if_approved_4060dd25), entitlementAmount(row.refund.ticks, row.refund.unit, row.refund.ticksPerUnit))
                        Text(entitlementLabel(row.refundDestination))
                        row.expiredRefundTicks?.let { amount -> row.refund?.let { q -> KeyValue(inlineText(R.string.inline_refund_assigned_to_expired_82f69362), entitlementAmount(amount, q.unit, q.ticksPerUnit)) } }
                    }
                    row.reviewReason?.let { Text(inlineText(R.string.inline_review_reason_a534f45a) + it) }; row.reviewedAt?.let { Text(PayrollDateDisplay.instant(it, s.configuration?.timezone ?: "Asia/Singapore") ?: entitlementTime(it, s.configuration?.timezone ?: "Asia/Singapore")) }
                    row.blockers.forEach { Notice(entitlementBlocker(it)) }
                    TextButton(onClick = { controller.leave(row.requestId, if (row.personId == s.identity.personId) "mine" else "review") }, enabled = !s.loading, modifier = Modifier.testTag("entitlement-original-leave")) { Text(inlineText(R.string.inline_read_original_leave_f8f280d9)) }
                    if (row.canCancel) OutlinedButton(onClick = { action = "cancel" }, enabled = !s.loading && s.pending == null, modifier = Modifier.testTag("entitlement-revocation-cancel")) { Text(inlineText(R.string.inline_withdraw_revocation_request_4ec325a3)) }
                    if (row.canReview && (row.calculationMode != "roster" || s.rosterCapability?.rosterRevocationReview == true)) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(onClick = { action = "approved" }, enabled = !s.loading && s.pending == null, modifier = Modifier.testTag("entitlement-revocation-approve")) { Text(inlineText(R.string.inline_approve_revocation_a4849fb0)) }
                        OutlinedButton(onClick = { action = "rejected" }, enabled = !s.loading && s.pending == null, modifier = Modifier.testTag("entitlement-revocation-reject")) { Text(inlineText(R.string.inline_reject_revocation_d6fb847e)) }
                    }
                } } }
                EntitlementView.LEAVE -> s.leave?.let { row ->
                    item { EntitlementCard {
                        Text(row.personName, style = MaterialTheme.typography.titleMedium); Text(row.displayPolicyName() ?: leaveTypeLabel(row.leaveType)); Text(revocationDateRange(row.startOn, row.endOn)); Text(entitlementLabel(row.status)); Text(row.reason)
                        LeaveRequestProgress(row, s.configuration?.timezone ?: "Asia/Singapore", if (row.personId == s.identity.personId) ({ source -> model.holidayController.openSource(source, row.personId) }) else null)
                        if (row.calculationMode == "roster") row.segments?.let { RosterLeaveDetails(it) }
                        if (row.canRequestRevocation) Button(onClick = { action = "request" }, enabled = !s.loading && s.pending == null, modifier = Modifier.testTag("entitlement-request-revocation")) { Text(inlineText(R.string.inline_request_whole_leave_revocation_9c603ddb)) }
                        row.revocation?.takeIf { it.canOpen }?.let { rev -> TextButton(onClick = { controller.revocation(rev.id) }, enabled = !s.loading) { Text(inlineText(R.string.inline_read_revocation_request_753df1f9)) } }
                    } }
                }
                EntitlementView.ACCRUAL -> s.accrual?.let { preview ->
                    item { EntitlementCard {
                        Text(inlineText(R.string.inline_accrual_preview_not_posted_aeb95bd2), style = MaterialTheme.typography.titleLarge); Text(configuredText(preview.policy.name, preview.policy.nameTranslations)); Text(preview.asOf)
                        KeyValue(inlineText(R.string.inline_due_quantity_e2789fd8), entitlementAmount(preview.totalTicks, preview.policy.unit, preview.policy.ticksPerUnit))
                        preview.blockers.forEach { Notice(entitlementBlocker(it)) }
                        if (preview.canApply) Button(onClick = { action = "accrual" }, enabled = !s.loading && s.pending == null, modifier = Modifier.testTag("entitlement-accrual-apply")) { Text(inlineText(R.string.inline_post_this_accrual_af0bd777)) }
                    } }
                    preview.periods.forEach { period -> item(key = period.key) { EntitlementCard {
                        Text(period.key); Text("${period.validFrom} → ${period.expiresOn ?: inlineText(R.string.inline_no_expiry_4266891d)}"); Text(entitlementAmount(period.ticks, preview.policy.unit, preview.policy.ticksPerUnit))
                        if (period.immediatelyExpired) Notice(inlineText(R.string.inline_this_past_period_will_be_posted_directly_t_d8ed2a46))
                    } } }
                }
                EntitlementView.CALCULATION -> s.calculation?.let { value ->
                    val preview = attendanceSchedulePreview(value)
                    item { Text(inlineText(R.string.inline_saved_source_calculation_3b781680), style = MaterialTheme.typography.titleLarge); Text(value["id"]?.jsonPrimitive?.content.orEmpty()) }
                    value["sourceCurrent"]?.jsonPrimitive?.booleanOrNull?.let { current -> item { Notice(if (current) inlineText(R.string.inline_saved_source_still_matches_4efa89b5) else inlineText(R.string.inline_source_changed_this_is_the_saved_historica_0d234a48)) } }
                    item { SchedulePreviewCard(preview, historical = true) }
                    item { TextButton(onClick = { s.lotId?.let(controller::lot) }, enabled = !s.loading) { Text(inlineText(R.string.inline_back_to_credit_lot_c65b3775)) } }
                }
            }
        }
    }
    action?.let { selected ->
        var reason by remember(selected) { mutableStateOf("") }
        AlertDialog(onDismissRequest = { action = null }, title = { Text(when (selected) {
            "request" -> inlineText(R.string.inline_request_whole_leave_revocation_9c603ddb)
            "cancel" -> inlineText(R.string.inline_withdraw_revocation_request_4ec325a3)
            "approved" -> inlineText(R.string.inline_approve_whole_leave_revocation_dd09e23b)
            "rejected" -> inlineText(R.string.inline_reject_revocation_request_df6f767b)
            else -> inlineText(R.string.inline_post_the_displayed_accrual_1661ec8b)
        }) }, text = { Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(if (selected == "accrual") inlineText(R.string.inline_only_the_displayed_server_preview_will_be_d4ab4182) else stringResource(R.string.leave_revocation_action_note))
            if (selected == "approved") s.revocation?.blockers?.forEach { Notice(entitlementBlocker(it)) }
            if (selected != "accrual") OutlinedTextField(reason, { reason = it.take(1000) }, label = { Text(inlineText(R.string.inline_reason_5c9c44e9)) }, minLines = 2, modifier = Modifier.testTag("entitlement-action-reason"))
        } }, confirmButton = { TextButton(onClick = {
            action = null
            when (selected) { "request" -> controller.requestRevocation(reason); "accrual" -> controller.applyAccrual(); else -> controller.decideRevocation(selected, reason) }
        }, enabled = !s.loading && (selected == "accrual" || reason.isNotBlank()) && (selected != "approved" || s.revocation?.blockers?.isEmpty() == true), modifier = Modifier.testTag("entitlement-action-confirm")) { Text(inlineText(R.string.inline_confirm_563fd5ab)) } }, dismissButton = { TextButton(onClick = { action = null }) { Text(inlineText(R.string.inline_back_5db5cac5)) } })
    }
}

@Composable private fun EntitlementCard(content: @Composable ColumnScope.() -> Unit) {
    Card(Modifier.fillMaxWidth()) { Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(9.dp), content = content) }
}
@Composable private fun AccountSummary(row: EntitlementAccount) {
    Text(configuredText(row.policyName, row.policyNameTranslations), style = MaterialTheme.typography.titleMedium); Text(row.personName); Text(inlineText(R.string.inline_as_of_8d42069a) + row.asOf)
    KeyValue(inlineText(R.string.inline_available_now_7657b42d), entitlementAmount(row.availableTicks, row.unit, row.ticksPerUnit), strong = true)
    listOf(inlineText(R.string.inline_posted_total_including_transfers_in_b8af9d59) to row.grantedTicks, inlineText(R.string.inline_reserved_3deef93e) to row.reservedTicks, inlineText(R.string.inline_used_d0310968) to row.usedTicks, inlineText(R.string.inline_expired_70446d7c) to row.expiredTicks, inlineText(R.string.inline_reversed_c1010992) to row.revokedTicks, inlineText(R.string.inline_transferred_out_a86d2cc3) to row.transferredOutTicks, inlineText(R.string.inline_future_effective_14ed7530) to row.futureTicks, inlineText(R.string.inline_expiry_due_9f39b79f) to row.dueExpiryTicks, inlineText(R.string.inline_accrual_due_not_posted_f9e92511) to row.accrualDueTicks).forEach { (label, value) -> KeyValue(label, entitlementAmount(value, row.unit, row.ticksPerUnit)) }
    if (row.settlementDueYears.isNotEmpty()) Notice(inlineText(R.string.inline_annual_settlement_is_pending_15a6f231) + row.settlementDueYears.joinToString())
    row.legacyPolicyKey?.let { Text(inlineText(R.string.inline_legacy_minute_funding_was_permanently_clos_e8383d57), style = MaterialTheme.typography.bodySmall) }
}
@Composable private fun LotSummary(row: EntitlementLot) {
    Text(entitlementLabel(row.status), style = MaterialTheme.typography.titleMedium); Text(row.id, style = MaterialTheme.typography.bodySmall)
    Text("${row.validFrom} → ${row.expiresOn ?: inlineText(R.string.inline_no_expiry_4266891d)}")
    listOf(inlineText(R.string.inline_posted_quantity_be58ba56) to row.grantedTicks, inlineText(R.string.inline_available_in_this_lot_0a4a9d2b) to row.availableTicks, inlineText(R.string.inline_reserved_3deef93e) to row.reservedTicks, inlineText(R.string.inline_used_d0310968) to row.usedTicks, inlineText(R.string.inline_expired_03ec2644) to row.expiredTicks, inlineText(R.string.inline_reversed_7547b649) to row.revokedTicks, inlineText(R.string.inline_transferred_out_317d273d) to row.transferredOutTicks).forEach { (label, value) -> KeyValue(label, entitlementAmount(value, row.unit, row.ticksPerUnit)) }
    Text(inlineText(R.string.inline_carry_generation_dd39c6da) + row.carryGeneration)
}
@Composable private fun CycleCard(row: EntitlementCycle, unit: String, scale: Int, timezone: String) = EntitlementCard {
    Text("${row.year} · ${entitlementLabel(row.status)}", style = MaterialTheme.typography.titleMedium)
    Text(inlineText(R.string.inline_frozen_annual_rule_policy_revision_9c2b27c4) + row.policyRevision)
    Text(inlineText(R.string.inline_carry_enabled_ce0c14e5) + if (row.carryRule.enabled) inlineText(R.string.inline_yes_4e00e018) else inlineText(R.string.inline_no_739dd587))
    KeyValue(inlineText(R.string.inline_ratio_basis_points_3439efff), "${row.carryRule.ratioBasisPoints}/10000")
    KeyValue(inlineText(R.string.inline_cap_a389b2bf), row.carryRule.capTicks?.let { entitlementAmount(it, unit, scale) } ?: inlineText(R.string.inline_explicitly_unlimited_f3fdf03f))
    KeyValue(inlineText(R.string.inline_validity_in_months_7eda068f), "${row.carryRule.validMonths}"); KeyValue(inlineText(R.string.inline_maximum_carry_generations_83bbc434), "${row.carryRule.maxGenerations}")
    listOf(inlineText(R.string.inline_eligible_e6efa77f) to row.eligibleTicks, inlineText(R.string.inline_carried_139da34d) to row.carriedTicks, inlineText(R.string.inline_expired_70446d7c) to row.expiredTicks).forEach { (label, value) -> KeyValue(label, value?.let { entitlementAmount(it, unit, scale) } ?: inlineText(R.string.inline_not_settled_not_provided_ace8d466)) }
    if (row.settledAt != null) Text(entitlementTime(row.settledAt, timezone))
}
@Composable private fun <T> EntitlementPages(page: Page<T>, loading: Boolean, select: (Int) -> Unit) {
    val pages = maxOf(1, (page.total + page.pageSize - 1) / maxOf(1, page.pageSize))
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
        TextButton(onClick = { select(page.page - 1) }, enabled = !loading && page.page > 1, modifier = Modifier.testTag("entitlement-previous")) { Text(inlineText(R.string.inline_previous_3438eb72)) }
        Text("${page.page}/$pages · ${page.total}", Modifier.padding(top = 12.dp).testTag("entitlement-pagination"))
        TextButton(onClick = { select(page.page + 1) }, enabled = !loading && page.page < pages, modifier = Modifier.testTag("entitlement-next")) { Text(inlineText(R.string.inline_next_f9809aea)) }
    }
}
