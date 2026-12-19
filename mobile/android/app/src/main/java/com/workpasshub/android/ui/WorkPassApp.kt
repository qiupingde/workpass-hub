package com.workpasshub.android.ui

import com.workpasshub.android.i18n.inlineText

import android.app.DatePickerDialog
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.workpasshub.android.BuildConfig
import com.workpasshub.android.R
import com.workpasshub.android.data.*
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonPrimitive
import java.time.Instant
import java.time.YearMonth
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

@Composable fun WorkPassApp(model: WorkPassViewModel) {
    val state by model.state.collectAsStateWithLifecycle()
    val holidayState by model.holidayController.state.collectAsStateWithLifecycle()
    val entitlementState by model.entitlementController.state.collectAsStateWithLifecycle()
    val quantityState by model.quantityController.state.collectAsStateWithLifecycle()
    val planningState by model.planningController.state.collectAsStateWithLifecycle()
    val workLimitState by model.workLimitController.state.collectAsStateWithLifecycle()
    val rosterState by model.rosterController.state.collectAsStateWithLifecycle()
    val batchState by model.batchController.state.collectAsStateWithLifecycle()
    val workHistoryState by model.workHistoryController.state.collectAsStateWithLifecycle()
    val familyState by model.familyController.state.collectAsStateWithLifecycle()
    val ownOrganizationState by model.ownOrganizationController.state.collectAsStateWithLifecycle()
    val contactState by model.contactController.state.collectAsStateWithLifecycle()
    val snackbar = remember { SnackbarHostState() }
    val message = state.message?.let { friendlyMessage(it) }
    LaunchedEffect(message) { if (message != null) { snackbar.showSnackbar(message); model.dismissMessage() } }
    if (state.error != null) {
        AlertDialog(onDismissRequest = model::dismissError, title = { Text(stringResource(R.string.error_title)) },
            text = { LocalizedErrorContent(state.error!!, state.errorLanguage) }, confirmButton = { TextButton(onClick = model::dismissError) { Text(stringResource(R.string.ok)) } },
            dismissButton = if (state.error == "leave_withdrawal_pending") {
                { TextButton(onClick = { model.dismissError(); model.recoverLeaveWithdrawal() }, modifier = Modifier.testTag("leave-withdrawal-recover")) { Text(stringResource(R.string.retry)) } }
            } else if (state.error == "leave_withdrawal_uncertain") {
                { TextButton(onClick = { model.dismissError(); model.refresh() }, modifier = Modifier.testTag("leave-withdrawal-refresh")) { Text(stringResource(R.string.refresh)) } }
            } else if (state.error == "entitlement_unknown_outcome" && state.leaveDraft != null) {
                { TextButton(onClick = { model.dismissError(); model.openEntitlements() }, modifier = Modifier.testTag("leave-recover-previous")) { Text(inlineText(R.string.inline_check_the_previous_action_s_result_1316238c)) } }
            } else null)
    }
    when {
        ownOrganizationState != null && state.boot != null -> com.workpasshub.android.ui.profile.OwnOrganizationScreen(model)
        workHistoryState != null && state.boot != null -> com.workpasshub.android.ui.profile.WorkHistoryScreen(model)
        familyState != null && state.boot != null -> com.workpasshub.android.ui.profile.FamilyScreen(model)
        contactState != null && state.boot != null -> com.workpasshub.android.ui.profile.ContactScreen(model)
        holidayState != null && state.boot != null -> com.workpasshub.android.ui.holiday.HolidayScreen(model)
        entitlementState != null && state.boot != null -> com.workpasshub.android.ui.entitlement.EntitlementScreen(model)
        planningState != null && state.boot != null -> com.workpasshub.android.ui.planning.PlanningScreen(model)
        quantityState != null && state.boot != null -> com.workpasshub.android.ui.workquantity.WorkQuantityScreen(model)
        workLimitState != null && state.boot != null -> com.workpasshub.android.ui.worklimit.WorkLimitScreen(model)
        rosterState != null && state.boot != null -> com.workpasshub.android.ui.roster.RosterScreen(model)
        batchState != null && state.boot != null && state.timeDraft == null -> com.workpasshub.android.ui.timebatch.TimeBatchScreen(model)
        state.attendanceOpen -> AttendanceScreen(model)
        state.schedule != null && state.boot != null -> ScheduleScreen(state, model)
        state.conflicts != null && state.boot != null -> ConflictsScreen(state, model)
        state.faceScreen -> FaceCaptureScreen(state, model)
        state.timeDraft != null -> TimeEditor(state, model)
        state.leaveDraft != null -> LeaveEditor(state, model)
        state.boot == null -> TenantSignInScreen(state, model)
        else -> MainWorkspace(state, model, snackbar)
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable private fun MainWorkspace(state: WorkPassState, model: WorkPassViewModel, snackbar: SnackbarHostState) {
    val boot = state.boot!!
    var companiesOpen by remember { mutableStateOf(false) }
    val tabs = workspaceDestinations(boot, state.leaveConfiguration?.canReview == true)
    Scaffold(snackbarHost = { SnackbarHost(snackbar) }, topBar = {
        TopAppBar(title = { Column { Text(stringResource(state.destination.label()), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold)
            Box { TextButton(onClick = { companiesOpen = true }, enabled = boot.companies.size > 1 && !state.busy && !state.claimLocked, contentPadding = PaddingValues(0.dp)) {
                Text(boot.company?.name ?: stringResource(R.string.switch_company), style = MaterialTheme.typography.labelMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (boot.companies.size > 1) Icon(Icons.Default.ArrowDropDown, contentDescription = stringResource(R.string.switch_company))
            }
                DropdownMenu(companiesOpen, { companiesOpen = false }) { boot.companies.forEach { company ->
                    DropdownMenuItem(text = { Text(company.name) }, onClick = { companiesOpen = false; model.switchCompany(company.id) })
                } }
            }
        } }, actions = { IconButton(onClick = model::refresh, enabled = !state.loading && !state.busy && !state.claimLocked && boot.company != null) { Icon(Icons.Default.Refresh, stringResource(R.string.refresh)) } })
    }, bottomBar = {
        WorkspaceBottomNavigation(tabs, state.destination, state.busy || state.claimLocked, model::navigate)
    }) { padding ->
        Column(Modifier.padding(padding).fillMaxSize()) {
            if (state.loading || state.busy) LinearProgressIndicator(Modifier.fillMaxWidth())
            if (boot.company == null && state.destination != Destination.PROFILE) {
                EmptyState(stringResource(R.string.no_company_title), stringResource(R.string.no_company_body)) { model.reconnect() }
            } else when (state.destination) {
                Destination.HOME -> HomeScreen(state, model)
                Destination.TIME -> TimesheetsScreen(state, model)
                Destination.PEOPLE -> PeopleScreen(state, model)
                Destination.LEAVE -> LeaveScreen(state, model)
                Destination.CLAIMS -> ClaimScreen(state, model)
                Destination.INBOX -> InboxScreen(state, model)
                        Destination.PAYROLL -> com.workpasshub.android.ui.payroll.PayrollScreen(model)
                Destination.PROFILE -> ProfileScreen(state, model)
            }
        }
    }
}

/** Bottom navigation always uses its dedicated short copy; page titles remain complete. */
@Composable internal fun WorkspaceBottomNavigation(
    tabs: List<Destination>, current: Destination, busy: Boolean,
    navigate: (Destination) -> Unit, modifier: Modifier = Modifier,
) {
    // Reserve two scaled text lines for every item so wrapped labels keep icons aligned.
    val labelHeight = with(LocalDensity.current) { MaterialTheme.typography.labelMedium.lineHeight.toDp() * 2 }
    val minimumHeight = maxOf(80.dp, labelHeight + 44.dp) // 24dp icon, 4dp gap and 16dp vertical padding.
    NavigationBar(modifier = modifier.heightIn(min = minimumHeight), containerColor = MaterialTheme.colorScheme.surface, tonalElevation = 0.dp) {
        tabs.forEach { destination ->
            val fullLabel = stringResource(destination.label())
            val tag = destination.name.lowercase(Locale.ROOT)
            NavigationBarItem(
                modifier = Modifier.testTag("nav-$tag").semantics { contentDescription = fullLabel },
                selected = current == destination || (destination == Destination.HOME && (current == Destination.CLAIMS || (current == Destination.PAYROLL && Destination.PAYROLL !in tabs))),
                onClick = { navigate(destination) }, enabled = !busy,
                icon = { Icon(when (destination) { Destination.HOME -> Icons.Default.Home; Destination.TIME -> WorkspaceIcons.Attendance; Destination.PEOPLE -> WorkspaceIcons.Team; Destination.LEAVE -> WorkspaceIcons.Leave; Destination.PAYROLL -> WorkspaceIcons.Payroll; else -> Icons.Default.AccountCircle }, null, Modifier.testTag("nav-icon-$tag")) },
                label = { Box(Modifier.heightIn(min = labelHeight), contentAlignment = Alignment.TopCenter) {
                    Text(stringResource(destination.compactLabel()), Modifier.testTag("nav-label-$tag"), maxLines = 2, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center)
                } },
            )
        }
    }
}

@Composable private fun HomeScreen(state: WorkPassState, model: WorkPassViewModel) {
    val boot = state.boot!!
    val summary = boot.summary
    fun minutes(key: String) = summary?.get(key)?.jsonPrimitive?.intOrNull ?: 0
    val showClaims = boot.membership?.personId != null || "leave.approve" in boot.permissions
    val actionColumns = if (LocalConfiguration.current.screenWidthDp < 360 || LocalConfiguration.current.fontScale > 1.15f) 1 else 2
    val actions = buildList {
        add(HomeAction(state.unread?.let { stringResource(R.string.inbox_unread_count, it) } ?: stringResource(R.string.inbox), Icons.Default.Notifications) { model.navigate(Destination.INBOX) })
        if (boot.capabilities.canRecordTime) add(HomeAction(stringResource(R.string.record_time), Icons.Default.Add) { model.editTime() })
        if ("time.write" in boot.permissions) add(HomeAction(inlineText(R.string.inline_bulk_timesheets_c8697a0b), WorkspaceIcons.Attendance, model.batchController::open))
        if (boot.capabilities.canReviewTime) add(HomeAction(stringResource(R.string.review_time) + " · " + minutes("pendingTimesheets"), WorkspaceIcons.Review) { model.navigate(Destination.TIME); model.setTimeStatus("submitted") })
        if (boot.capabilities.canReadTime && !boot.capabilities.canRecordTime) add(HomeAction(stringResource(R.string.view_time), WorkspaceIcons.Attendance) { model.navigate(Destination.TIME) })
        if (boot.membership?.personId != null) add(HomeAction(stringResource(R.string.leave_new), WorkspaceIcons.Leave, model::newLeave))
        if (showClaims) add(HomeAction(stringResource(R.string.claim_copy_0), WorkspaceIcons.Payroll) { model.navigate(Destination.CLAIMS) })
        add(HomeAction(inlineText(R.string.inline_entitlements_and_leave_revocations_885d62ed), WorkspaceIcons.Credits, model::openEntitlements))
        if (state.leaveConfiguration?.canReview == true) add(HomeAction(stringResource(R.string.leave_review), WorkspaceIcons.Review) { model.openLeaves("review") })
        if (boot.capabilities.canReadPayroll) add(HomeAction(stringResource(R.string.view_payroll), WorkspaceIcons.Payroll) { model.navigate(Destination.PAYROLL) })
    }
    LazyColumn(Modifier.testTag("home-list"), contentPadding = PaddingValues(20.dp), verticalArrangement = Arrangement.spacedBy(18.dp)) {
        item { WorkdayWelcome(boot.profile?.fullName ?: boot.user.name, roleLabel(boot.membership?.role ?: ""), singaporeToday()) }
        if (boot.membership?.personId != null && "self.clock" in boot.permissions) item { FaceAttendanceCard(state, model) }
        else if (boot.membership?.personId == null && "self.clock" in boot.permissions) item { Notice(stringResource(R.string.face_link_required)) }
        if (state.attendanceConfiguration?.canRead == true) item { ActionCard(inlineText(R.string.inline_attendance_clock_break_corrections_95be0442), WorkspaceIcons.Attendance, state.busy, model::openAttendance) }
        if (state.scheduleConfiguration?.canRead == true) item { ActionCard(stringResource(R.string.schedule_title), Icons.Default.DateRange, state.busy, model.scheduleController::open) }
        if (showClaims) item { ActionCard(stringResource(R.string.claim_copy_0), WorkspaceIcons.Payroll, state.busy) { model.navigate(Destination.CLAIMS) } }
        if (boot.capabilities.canReadTime) item {
            Text(stringResource(R.string.month_summary), style = MaterialTheme.typography.labelLarge, modifier = Modifier.padding(bottom = 10.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Metric(stringResource(R.string.normal_hours), hours(minutes("normalMinutes")), Modifier.weight(1f))
                Metric(stringResource(R.string.overtime_hours), hours(minutes("otMinutes")), Modifier.weight(1f))
            }
        }
        if ((state.reviewPendingLeave ?: 0) > 0) item { ActionCard(stringResource(R.string.leave_pending_reviews, state.reviewPendingLeave!!), WorkspaceIcons.Review, state.busy) { model.openLeaves("review", "pending") } }
        if ((state.myPendingLeave ?: 0) > 0) item { ActionCard(stringResource(R.string.leave_my_pending, state.myPendingLeave!!), WorkspaceIcons.Leave, state.busy) { model.openLeaves("mine", "pending") } }
        item { OutlinedButton(onClick = model.quantityController::open, enabled = !state.busy, modifier = Modifier.fillMaxWidth().testTag("home-work-quantities")) { Text(inlineText(R.string.inline_work_quantities_and_allowances_54eb7936)) } }
        item { Text(stringResource(R.string.quick_actions), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold) }
        actions.chunked(actionColumns).forEach { row -> item { QuickActionRow(row, state.busy) } }
    }
}

@Composable internal fun FaceAttendanceCard(state: WorkPassState, model: WorkPassViewModel) {
    val face = state.face
    var confirmWithdraw by remember { mutableStateOf(false) }
    if (confirmWithdraw) AlertDialog(onDismissRequest = { confirmWithdraw = false }, title = { Text(stringResource(R.string.face_withdraw)) }, text = { Text(stringResource(R.string.face_withdraw_confirm)) },
        confirmButton = { TextButton(onClick = { confirmWithdraw = false; model.withdrawFace() }, modifier = Modifier.testTag("face-withdraw-confirm")) { Text(stringResource(R.string.face_withdraw)) } },
        dismissButton = { TextButton(onClick = { confirmWithdraw = false }) { Text(inlineText(R.string.inline_cancel_998b9c48)) } })
    Card(modifier = Modifier.fillMaxWidth(), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.primaryContainer)) {
        Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            WorkspaceSectionHeading(stringResource(R.string.face_attendance), Icons.Default.Face)
            when {
                face == null -> Text(stringResource(if (state.loading) R.string.loading else R.string.face_unavailable))
                // Withdrawal never depends on the recognition service being up.
                face.profile?.status == "pending" -> {
                    Text(stringResource(R.string.face_pending))
                    TextButton(onClick = { confirmWithdraw = true }, enabled = !state.busy, modifier = Modifier.testTag("face-withdraw")) { Text(stringResource(R.string.face_withdraw)) }
                }
                !face.capabilities.configured || !face.capabilities.recognitionReady -> {
                    Text(stringResource(R.string.face_unavailable))
                    if (face.profile?.status == "active") TextButton(onClick = { confirmWithdraw = true }, enabled = !state.busy, modifier = Modifier.testTag("face-withdraw")) { Text(stringResource(R.string.face_withdraw)) }
                }
                face.profile?.status != "active" -> {
                    Text(stringResource(if (face.profile?.status == "rejected") R.string.face_rejected else R.string.face_unregistered))
                    face.profile?.reviewReason?.takeIf { it.isNotBlank() }?.let { Text(it) }
                    val availability = faceCaptureAvailability(face.capabilities)
                    FaceCaptureNotice(availability)
                    Button(onClick = { model.beginFace("enroll") }, enabled = !state.busy && !state.loading && availability in setOf(FaceCaptureAvailability.READY, FaceCaptureAvailability.OPTIONAL_LIVENESS)) { Text(stringResource(R.string.face_register)) }
                }
                else -> {
                    Text(stringResource(R.string.face_active))
                    val availability = faceCaptureAvailability(face.capabilities)
                    val captureAllowed = availability in setOf(FaceCaptureAvailability.READY, FaceCaptureAvailability.OPTIONAL_LIVENESS)
                    FaceCaptureNotice(availability)
                    val open = face.clock.openSession
                    if (open != null) {
                        Text(stringResource(R.string.clock_open, timeLabel(open.startedAt)))
                        if (state.attendanceConfiguration?.openClock?.breakState == "on_break") {
                            Text(inlineText(R.string.inline_end_the_current_break_before_clocking_out_eccabea1))
                            OutlinedButton(onClick = model::openAttendance, enabled = !state.busy) { Text(attendanceLabel("break_end")) }
                        } else Button(onClick = { model.beginFace("clock_out", open.siteId) }, enabled = captureAllowed && !state.busy && !state.loading && state.attendanceConfiguration?.openClock?.canClockOut != false, modifier = Modifier.testTag("face-open-clock-out")) { Text(stringResource(R.string.clock_out)) }
                    } else if (state.attendanceConfiguration?.pendingFaceClockAmbiguous == true) {
                        Notice(stringResource(R.string.attendance_pending_ambiguous))
                        TextButton(onClick = model::openAttendance, enabled = !state.busy && !state.loading, modifier = Modifier.testTag("face-pending-ambiguous")) { Text(stringResource(R.string.attendance_pending_view)) }
                    } else if (state.attendanceConfiguration?.pendingFaceClock != null) {
                        val pending = state.attendanceConfiguration.pendingFaceClock
                        Notice(stringResource(R.string.attendance_pending_face_clock))
                        Text(pending.siteName, style = MaterialTheme.typography.bodyMedium)
                        Button(onClick = { model.beginFace("clock_out", pending.siteId) }, enabled = captureAllowed && !state.busy && !state.loading, modifier = Modifier.testTag("face-pending-clock-out")) { Text(stringResource(R.string.clock_out)) }
                        TextButton(onClick = { model.openHeldFaceAttendance(pending.eventId) }, enabled = !state.busy && !state.loading) { Text(stringResource(R.string.attendance_pending_view)) }
                    } else {
                        Text(stringResource(R.string.attendance_sites_nearby), style = MaterialTheme.typography.bodyMedium)
                        Button(onClick = { model.beginFace("clock_in") }, enabled = captureAllowed && !state.busy && !state.loading, modifier = Modifier.testTag("face-nearby-clock-in")) { Text(stringResource(R.string.clock_in)) }
                    }
                    TextButton(onClick = { confirmWithdraw = true }, enabled = !state.busy, modifier = Modifier.testTag("face-withdraw")) { Text(stringResource(R.string.face_withdraw)) }
                }
            }
        }
    }
}

@Composable private fun FaceCaptureNotice(value: FaceCaptureAvailability) {
    val id = when (value) {
        FaceCaptureAvailability.READY -> null
        FaceCaptureAvailability.REQUIRED_UNAVAILABLE -> R.string.face_capture_liveness_required
        FaceCaptureAvailability.OPTIONAL_LIVENESS -> R.string.face_capture_liveness_optional
        FaceCaptureAvailability.UNKNOWN -> R.string.face_capture_liveness_unknown
    }
    if (id != null) Text(stringResource(id), style = MaterialTheme.typography.bodySmall)
}

@Composable private fun TimesheetsScreen(state: WorkPassState, model: WorkPassViewModel) {
    var action by remember { mutableStateOf<Pair<Timesheet, String>?>(null) }
    LazyColumn(Modifier.testTag("time-list"),contentPadding = PaddingValues(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        if (state.timeRequestId != null) item { TextButton(onClick = model::closeInboxTimesheet, enabled = !state.busy && !state.loading, modifier = Modifier.testTag("time-return-list")) { Text(stringResource(R.string.back)) } }
        if (state.timeRequestId == null) item { MonthSelector(state.month, model::setMonth, !state.loading && !state.busy) }
        if (state.timeRequestId == null)
        item {
            Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                listOf("", "draft", "submitted", "approved", "rejected").forEach { status -> FilterChip(selected = state.timeStatus == status, onClick = { model.setTimeStatus(status) }, enabled = !state.loading && !state.busy, label = { Text(statusLabel(status)) }) }
            }
        }
        if (state.boot!!.capabilities.canRecordTime) item { Button(onClick = { model.editTime() }, enabled = !state.busy, modifier = Modifier.fillMaxWidth()) { Icon(Icons.Default.Add, null); Spacer(Modifier.width(8.dp)); Text(stringResource(R.string.record_time)) } }
        item { OutlinedButton(onClick = model.quantityController::open, enabled = !state.busy, modifier = Modifier.fillMaxWidth().testTag("time-work-quantities")) { Text(inlineText(R.string.inline_work_quantities_and_allowances_54eb7936)) } }
        if ("time.write" in state.boot!!.permissions) item { OutlinedButton(onClick=model.batchController::open, enabled=!state.busy, modifier=Modifier.fillMaxWidth().testTag("time-open-batch")){ Text(inlineText(R.string.inline_bulk_timesheets_c8697a0b)) } }
        if ("time.write" in state.boot!!.permissions) item { OutlinedButton(onClick=model.workLimitController::openRequests,enabled=!state.busy,modifier=Modifier.fillMaxWidth().testTag("time-limit-requests")){Text(inlineText(R.string.inline_my_work_limit_exceptions_115809a6))} }
        if (state.timePage.items.isEmpty() && !state.loading) item { WorkspaceEmptyCard(stringResource(R.string.no_timesheets), stringResource(R.string.empty_filter_hint)) }
        items(state.timePage.items, key = { it.id }) { row ->
            Card(Modifier.testTag("time-${row.id}")) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) { Text(row.date, fontWeight = FontWeight.SemiBold); StatusBadge(row.status) }
                    Text(row.personName.ifBlank { state.boot.profile?.fullName ?: row.personId }, style = MaterialTheme.typography.titleMedium)
                    Text(row.siteName.ifBlank { row.siteId }, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Text(if (row.startTime != null && row.endTime != null) "${row.startTime} – ${row.endTime}" else stringResource(R.string.summary_only))
                    Text(stringResource(R.string.time_summary, hours(row.normalMinutes), hours(row.otMinutes)), style = MaterialTheme.typography.bodyMedium)
                    if (row.remark.isNotBlank()) Text(row.remark)
                    if (!row.reviewReason.isNullOrBlank()) Text(stringResource(R.string.review_note, row.reviewReason), color = MaterialTheme.colorScheme.error)
                    ConflictLink("timesheet", row.id, state.busy, model)
                    TextButton(onClick={model.workLimitController.openUsage(row)},enabled=!state.busy,modifier=Modifier.testTag("time-limits-${row.id}")){Text(inlineText(R.string.inline_cumulative_minutes_limits_e45576f1))}
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (row.canEdit) TextButton(onClick = { model.editTime(row) }, enabled = !state.busy) { Text(stringResource(R.string.edit)) }
                        if (row.canSubmit) TextButton(onClick = { action = row to "submit" }, enabled = !state.busy,modifier=Modifier.testTag("time-submit-${row.id}")) { Text(stringResource(R.string.submit)) }
                        if (row.canApprove) {
                            TextButton(onClick = { action = row to "approve" }, enabled = !state.busy,modifier=Modifier.testTag("time-approve-${row.id}")) { Text(stringResource(R.string.approve)) }
                        }
                        if (row.canReject) {
                            TextButton(onClick = { action = row to "reject" }, enabled = !state.busy) { Text(stringResource(R.string.reject)) }
                        }
                    }
                }
            }
        }
        item { PageFooter(state.timePage.items.size, state.timePage.total, state.loading, model::loadMore) }
    }
    action?.let { (row, command) ->
        var reason by remember(row.id, command) { mutableStateOf("") }
        AlertDialog(onDismissRequest = { action = null }, title = { Text(stringResource(when (command) { "reject" -> R.string.rejection_reason; "approve" -> R.string.confirm_approve; else -> R.string.confirm_submit })) },
            text = { Column(verticalArrangement = Arrangement.spacedBy(12.dp)) { Text("${row.personName} · ${row.date}"); if (command == "reject") OutlinedTextField(reason, { reason = it }, label = { Text(stringResource(R.string.rejection_reason)) }, modifier = Modifier.fillMaxWidth()) } },
            confirmButton = { TextButton(onClick = { model.timeAction(row, command, reason.trim()); action = null }, enabled = command != "reject" || reason.isNotBlank()) { Text(stringResource(R.string.ok)) } },
            dismissButton = { TextButton(onClick = { action = null }) { Text(stringResource(R.string.cancel)) } })
    }
}

@Composable private fun PeopleScreen(state: WorkPassState, model: WorkPassViewModel) {
    var search by rememberSaveable { mutableStateOf(state.peopleSearch) }
    LazyColumn(contentPadding = PaddingValues(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item { SearchField(search, { search = it }) { model.searchPeople(search.trim()) } }
        if (state.peoplePage.items.isEmpty() && !state.loading) item { WorkspaceEmptyCard(stringResource(R.string.no_people), stringResource(R.string.empty_filter_hint)) }
        items(state.peoplePage.items, key = { it.id }) { person ->
            Card { Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(person.fullName, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                Text(person.personnelCode, color = MaterialTheme.colorScheme.primary)
                if (person.occupation.isNotBlank()) Text(person.occupation, color = MaterialTheme.colorScheme.onSurfaceVariant)
                if (state.boot!!.capabilities.canRecordTime) TextButton(onClick = { model.editTime(personId = person.id) }, enabled = !state.busy) { Text(stringResource(R.string.record_time)) }
            } }
        }
        item { PageFooter(state.peoplePage.items.size, state.peoplePage.total, state.loading, model::loadMore) }
    }
}

@Composable private fun ProfileScreen(state: WorkPassState, model: WorkPassViewModel) {
    var signOutDialog by remember { mutableStateOf(false) }
    val boot = state.boot!!
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(20.dp), verticalArrangement = Arrangement.spacedBy(18.dp)) {
        Text(boot.user.name, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
        Card { Column(Modifier.fillMaxWidth().padding(18.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            boot.company?.let { KeyValue(stringResource(R.string.company_selected), it.name) }
            KeyValue(stringResource(R.string.role), roleLabel(boot.membership?.role ?: ""))
            boot.profile?.let { person -> KeyValue(stringResource(R.string.employee_number), person.personnelCode); if (person.occupation.isNotBlank()) KeyValue(stringResource(R.string.occupation), person.occupation) }
        } }
        AppearanceSettings()
        if (boot.profile != null && "self.read" in boot.permissions && boot.capabilities.canReadOwnOrganization) OutlinedButton(onClick = { model.ownOrganizationController.open() }, enabled = !state.busy, modifier = Modifier.fillMaxWidth().testTag("open-own-organization")) { Text(stringResource(R.string.own_organization_title)) }
        if (boot.profile != null && "self.read" in boot.permissions) OutlinedButton(onClick = { model.workHistoryController.open() }, enabled = !state.busy, modifier = Modifier.fillMaxWidth().testTag("open-work-history")) { Text(stringResource(R.string.work_history_title)) }
        if (boot.profile != null && "self.read" in boot.permissions) OutlinedButton(onClick = { model.familyController.open() }, enabled = !state.busy, modifier = Modifier.fillMaxWidth().testTag("open-family")) { Text(stringResource(R.string.family_title)) }
        if (boot.profile != null && "self.read" in boot.permissions) OutlinedButton(onClick = { model.contactController.open() }, enabled = !state.busy, modifier = Modifier.fillMaxWidth().testTag("open-contact")) { Text(stringResource(R.string.contact_title)) }
        LanguageSettings()
        CompanyAccountSettings(state, model)
        DetailSection(stringResource(R.string.account_security)) {
            Text(stringResource(R.string.session_note), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            if (boot.profile != null) OwnPasswordChange(state.busy) { current, next, done -> model.changeOwnPassword(current, next, done) }
        }
        OutlinedButton(onClick = { signOutDialog = true }, enabled = !state.busy, modifier = Modifier.fillMaxWidth()) { Text(stringResource(R.string.sign_out)) }
    }
    if (signOutDialog) AlertDialog(onDismissRequest = { signOutDialog = false }, title = { Text(stringResource(R.string.sign_out_confirm)) }, confirmButton = { TextButton(onClick = { signOutDialog = false; model.signOut() }) { Text(stringResource(R.string.sign_out)) } }, dismissButton = { TextButton(onClick = { signOutDialog = false }) { Text(stringResource(R.string.cancel)) } })
}

@Composable internal fun Notice(text: String) { Surface(color = MaterialTheme.colorScheme.surfaceVariant, shape = RoundedCornerShape(14.dp), modifier = Modifier.fillMaxWidth()) { Text(text, modifier = Modifier.padding(16.dp), style = MaterialTheme.typography.bodyMedium) } }
@Composable private fun Metric(label: String, value: String, modifier: Modifier) { Card(modifier, colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant)) { Column(Modifier.padding(18.dp)) { Text(label, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant); Spacer(Modifier.height(10.dp)); Text(value, style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.primary) } } }
@Composable private fun ActionCard(label: String, icon: androidx.compose.ui.graphics.vector.ImageVector, disabled: Boolean, action: () -> Unit) { Card(onClick = action, enabled = !disabled, modifier = Modifier.fillMaxWidth(), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant)) { Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) { WorkspaceIconBadge(icon, accent = if (icon == WorkspaceIcons.Attendance || icon == WorkspaceIcons.Review) WorkspaceAccent.SLATE else WorkspaceAccent.TEAL, enabled = !disabled); Text(label, style = MaterialTheme.typography.titleSmall, modifier = Modifier.weight(1f)); Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(20.dp)) } } }
@Composable internal fun KeyValue(label: String, value: String, strong: Boolean = false) {
    val compact = LocalConfiguration.current.screenWidthDp < 360 || LocalConfiguration.current.fontScale > 1.15f || value.length > 44
    if (compact) Column(Modifier.fillMaxWidth().padding(vertical = 3.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
        Text(label, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(value, style = if(strong) MaterialTheme.typography.titleMedium else MaterialTheme.typography.bodyMedium, fontWeight = if(strong) FontWeight.SemiBold else FontWeight.Normal)
    } else Row(Modifier.fillMaxWidth().padding(vertical = 5.dp), horizontalArrangement = Arrangement.spacedBy(20.dp), verticalAlignment = Alignment.Top) {
        Text(label, Modifier.weight(0.9f), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(value, Modifier.weight(1.1f), style = MaterialTheme.typography.bodyMedium, fontWeight = if(strong) FontWeight.SemiBold else FontWeight.Normal)
    }
}
@Composable internal fun StatusBadge(status: String) { Surface(color = if (status == "rejected") MaterialTheme.colorScheme.errorContainer else MaterialTheme.colorScheme.secondaryContainer, shape = RoundedCornerShape(50)) { Text(statusLabel(status), Modifier.padding(horizontal = 10.dp, vertical = 5.dp), style = MaterialTheme.typography.labelSmall) } }
@Composable private fun EmptyState(title: String, detail: String, retry: () -> Unit) { Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(24.dp), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) { WorkspaceEmptyCard(title, detail, Modifier.widthIn(max = 480.dp)) { Button(onClick = retry) { Text(stringResource(R.string.refresh)) } } } }
@Composable internal fun PageFooter(count: Int, total: Int, loading: Boolean, more: () -> Unit) { Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) { Text(stringResource(R.string.list_count, count, total), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant); if (count < total) TextButton(onClick = more, enabled = !loading) { Text(stringResource(R.string.load_more)) } } }
@Composable internal fun SearchField(search: String, change: (String) -> Unit, submit: () -> Unit) { Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) { OutlinedTextField(search, change, label = { Text(stringResource(R.string.search_people)) }, singleLine = true, modifier = Modifier.weight(1f)); IconButton(onClick = submit) { Icon(Icons.Default.Search, stringResource(R.string.search)) } } }
@Composable internal fun SelectionDialog(title: String, items: List<Pair<String, String>>, close: () -> Unit, select: (String) -> Unit, more: (() -> Unit)? = null) { AlertDialog(onDismissRequest = close, title = { Text(title) }, text = { Column(Modifier.heightIn(max = 380.dp).verticalScroll(rememberScrollState())) { items.forEach { (id, name) -> TextButton(onClick = { select(id) }, modifier = Modifier.fillMaxWidth()) { Text(name, modifier = Modifier.fillMaxWidth()) } }; if (more != null) TextButton(onClick = more) { Text(stringResource(R.string.load_more)) } } }, confirmButton = { TextButton(onClick = close) { Text(stringResource(R.string.cancel)) } }) }
@Composable internal fun MonthSelector(month: String, change: (String) -> Unit, enabled: Boolean, displayMonth: String = month) {
    val context = LocalContext.current
    val value = runCatching { YearMonth.parse(month) }.getOrDefault(YearMonth.now())
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
        IconButton(onClick = { change(value.minusMonths(1).toString()) }, enabled = enabled) { Icon(Icons.AutoMirrored.Filled.ArrowBack, stringResource(R.string.previous_month)) }
        TextButton(onClick = { DatePickerDialog(context, { _, year, m, _ -> change(YearMonth.of(year, m + 1).toString()) }, value.year, value.monthValue - 1, 1).show() }, enabled = enabled, modifier = Modifier.testTag("month-selector-current")) { Text(displayMonth, style = MaterialTheme.typography.titleMedium) }
        IconButton(onClick = { change(value.plusMonths(1).toString()) }, enabled = enabled) { Icon(Icons.Default.ArrowForward, stringResource(R.string.next_month)) }
    }
}
private fun Destination.label() = when (this) { Destination.HOME -> R.string.home; Destination.TIME -> R.string.time; Destination.PEOPLE -> R.string.people; Destination.LEAVE -> R.string.leave; Destination.CLAIMS -> R.string.claim_copy_0; Destination.INBOX -> R.string.inbox; Destination.PAYROLL -> R.string.payroll; Destination.PROFILE -> R.string.profile }
@Composable internal fun roleLabel(role: String): String = when (role) { "admin" -> stringResource(R.string.role_admin); "hr" -> stringResource(R.string.role_hr); "caseworker" -> stringResource(R.string.role_caseworker); "finance" -> stringResource(R.string.role_finance); "foreman" -> stringResource(R.string.role_foreman); "employee" -> stringResource(R.string.role_employee); else -> role }
@Composable internal fun statusLabel(status: String): String = when (status) { "" -> stringResource(R.string.all_statuses); "draft" -> stringResource(R.string.status_draft); "submitted" -> stringResource(R.string.status_submitted); "approved" -> stringResource(R.string.status_approved); "rejected" -> stringResource(R.string.status_rejected); "void" -> stringResource(R.string.status_void); "pending" -> stringResource(R.string.status_pending); "active" -> stringResource(R.string.status_active); "revoked" -> stringResource(R.string.status_revoked); "cancelled" -> stringResource(R.string.status_cancelled); else -> status }
internal fun hours(minutes: Int): String = String.format(Locale.getDefault(), "%.1f", minutes / 60.0)
private fun timeLabel(timestamp: Long): String = DateTimeFormatter.ofPattern("MM-dd HH:mm").withZone(ZoneId.of("Asia/Singapore")).format(Instant.ofEpochMilli(timestamp))

@Composable internal fun friendlyMessage(message: String): String {
    if (message.startsWith("attendance_receipt:")) return attendanceLabel(message.removePrefix("attendance_receipt:"))
    return friendlyMessageResource(message)?.let { stringResource(it) } ?: message
}

internal fun friendlyMessageResource(message: String): Int? = when (message) {
        "employee_login_error" -> R.string.employee_login_error; "platform_unavailable" -> R.string.platform_unavailable;
        "initial_password_error" -> R.string.initial_password_error; "password_change_uncertain" -> R.string.password_change_uncertain;
        "current_password_unverified" -> R.string.current_password_unverified; "password_changed" -> R.string.password_changed;
        "invalid_server" -> R.string.invalid_server; "server_root_required" -> R.string.server_root_required; "https_required" -> R.string.https_required
        "leave_format_unsupported" -> R.string.leave_format_unsupported;
        "entitlement_request_in_progress" -> R.string.leave_prior_request_processing
        "entitlement_unknown_outcome" -> R.string.inline_the_outcome_is_unknown_recover_the_origina_2b7d5d81
        "entitlement_recovery_unreadable" -> R.string.inline_the_saved_request_cannot_be_read_contact_h_45ea8a56
        "session_expired" -> R.string.session_expired; "request_failed" -> R.string.request_failed; "leave_withdrawal_uncertain" -> R.string.leave_withdrawal_uncertain; "leave_withdrawal_pending" -> R.string.leave_withdrawal_pending; "leave_withdrawal_storage_unavailable" -> R.string.leave_withdrawal_storage_unavailable; "leave_withdrawal_update_required" -> R.string.leave_withdrawal_update_required; "invalid_response" -> R.string.invalid_response; "response_too_large" -> R.string.response_too_large
        "company_required" -> R.string.company_required; "sign_in_required" -> R.string.sign_in_required; "select_person_site" -> R.string.select_person_site
        "invalid_date" -> R.string.invalid_date; "invalid_minutes" -> R.string.invalid_minutes; "break_requires_time" -> R.string.break_requires_time; "invalid_interval" -> R.string.invalid_interval; "minutes_mismatch" -> R.string.minutes_mismatch
        "face_session_expired" -> R.string.face_session_expired; "capture_required" -> R.string.capture_required; "consent_required" -> R.string.consent_required; "face_not_accepted" -> R.string.face_not_accepted; "photo_too_large" -> R.string.photo_too_large; "face_camera_unavailable" -> R.string.face_camera_unavailable
        "draft_saved" -> R.string.draft_saved; "action_saved" -> R.string.action_saved; "enrollment_pending" -> R.string.enrollment_pending; "face_withdrawn" -> R.string.face_withdrawn; "clock_saved" -> R.string.clock_saved
        "invalid_leave_type" -> R.string.invalid_leave_type; "invalid_leave_range" -> R.string.invalid_leave_range; "leave_reason_required" -> R.string.leave_reason_required; "leave_review_reason_required" -> R.string.leave_review_reason_required; "leave_submitted" -> R.string.leave_submitted
        "leave_invalid_unit" -> R.string.leave_invalid_unit; "leave_policy_required" -> R.string.leave_policy_required; "leave_partial_single_date" -> R.string.leave_partial_single_date; "leave_invalid_half" -> R.string.leave_invalid_half; "leave_invalid_hours" -> R.string.leave_invalid_hours; "leave_preview_stale" -> R.string.leave_preview_stale; "leave_updated" -> R.string.leave_updated
        "attendance_sites_changed" -> R.string.attendance_sites_changed; "clock_changed" -> R.string.inline_clock_session_changed_refresh_and_contact_7720bf6f
        "identity_changed" -> R.string.inline_employee_binding_or_authorization_changed_d8afbc1f
        "schedule_invalid_input" -> R.string.schedule_invalid_input; "schedule_invalid_interval" -> R.string.schedule_invalid_interval; "schedule_interval_limit" -> R.string.schedule_interval_limit
        else -> null
}

private fun Destination.compactLabel(): Int = when (this) { Destination.HOME -> R.string.home; Destination.TIME -> R.string.nav_time_short; Destination.PEOPLE -> R.string.nav_people_short; Destination.LEAVE -> R.string.nav_leave_short; Destination.CLAIMS -> R.string.nav_claims_short; Destination.PAYROLL -> R.string.nav_payroll_short; Destination.PROFILE -> R.string.nav_profile_short; Destination.INBOX -> R.string.inbox }
