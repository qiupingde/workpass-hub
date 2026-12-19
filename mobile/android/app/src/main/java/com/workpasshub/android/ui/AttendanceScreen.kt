package com.workpasshub.android.ui

import com.workpasshub.android.R
import com.workpasshub.android.i18n.inlineText

import android.Manifest
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import com.workpasshub.android.data.attendance.*
import com.workpasshub.android.location.ForegroundLocationReader
import java.time.YearMonth

@Composable internal fun AttendanceScreen(model: WorkPassViewModel) {
    val controller = model.attendanceController
    val state by controller.state.collectAsStateWithLifecycle()
    val current = state ?: return
    val context = LocalContext.current
    val lifecycle = LocalLifecycleOwner.current
    DisposableEffect(lifecycle) {
        val observer = LifecycleEventObserver { _, event -> if (event == Lifecycle.Event.ON_STOP) controller.cancelForegroundCapture() }
        lifecycle.lifecycle.addObserver(observer)
        onDispose { lifecycle.lifecycle.removeObserver(observer); controller.cancelForegroundCapture() }
    }
    var action by remember { mutableStateOf<String?>(null) }
    val permissions = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        action?.let { controller.record(it, ForegroundLocationReader(context)) }; action = null
    }
    var explainLocation by remember { mutableStateOf<String?>(null) }
    if (explainLocation != null) AlertDialog(onDismissRequest = { explainLocation = null }, title = { Text(attendanceLabel(explainLocation!!)) }, text = { Text(inlineText(R.string.inline_collect_location_once_while_this_screen_is_1b833e84)) }, confirmButton = { TextButton(onClick = { action = explainLocation; explainLocation = null; permissions.launch(arrayOf(Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.ACCESS_FINE_LOCATION)) }) { Text(inlineText(R.string.inline_continue_fd19155b)) } }, dismissButton = { TextButton(onClick = { explainLocation = null }) { Text(inlineText(R.string.inline_cancel_998b9c48)) } })
    if (current.error != null || current.message != null) AlertDialog(onDismissRequest = controller::dismissError, title = { Text(inlineText(R.string.inline_attendance_b54b9768)) }, text = { Text(attendanceError(current.error ?: current.message!!)) }, confirmButton = { TextButton(onClick = controller::dismissError) { Text(inlineText(R.string.inline_ok_3215dae8)) } })
    val onBack: () -> Unit = {
        if (current.draft != null || current.event != null || current.correction != null || current.day != null)
            controller.backDetail()
        else model.closeAttendance()
    }
    BackHandler(enabled = !current.loading, onBack = onBack)
    Surface(Modifier.fillMaxSize().safeDrawingPadding()) { Column {
        Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp), horizontalArrangement = Arrangement.SpaceBetween) {
            TextButton(onClick = onBack, enabled = !current.loading) { Text(inlineText(R.string.inline_back_5db5cac5)) }
            TextButton(onClick = controller::refresh, enabled = !current.loading && !current.offline) { Text(inlineText(R.string.inline_refresh_cba212b1)) }
        }
        Text(inlineText(R.string.inline_attendance_corrections_284ddf7d), style = MaterialTheme.typography.headlineSmall, modifier = Modifier.padding(horizontal = 20.dp))
        Text(current.companyName, modifier = Modifier.padding(horizontal = 20.dp), style = MaterialTheme.typography.bodySmall)
        if (current.offline) {
            Notice(inlineText(R.string.inline_offline_mode_last_verified_identity_only_a_b37e67b4))
            Row { TextButton(onClick = model::reconnect, modifier = Modifier.testTag("attendance-reconnect")) { Text(inlineText(R.string.inline_reconnect_d4e122d2)) }; TextButton(onClick = model::forgetSession) { Text(inlineText(R.string.inline_sign_out_on_this_device_46689831)) } }
        }
        if (current.loading) LinearProgressIndicator(Modifier.fillMaxWidth())
        when {
            current.draft != null -> AttendanceCorrectionEditor(current, controller)
            current.event != null -> AttendanceEventDetail(current, controller)
            current.correction != null -> AttendanceCorrectionDetail(current, controller)
            current.day != null -> AttendanceDayDetail(current, controller, model)
            else -> {
                Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    AttendanceTab.entries.filter { !current.offline || it in listOf(AttendanceTab.CLOCK, AttendanceTab.QUEUE) }.forEach { tab -> FilterChip(current.tab == tab, { controller.selectTab(tab) }, label = { Text(when (tab) { AttendanceTab.CLOCK -> inlineText(R.string.inline_clock_b41539fd); AttendanceTab.EVENTS -> inlineText(R.string.inline_evidence_ae6c4a18); AttendanceTab.DAYS -> inlineText(R.string.inline_days_3efe317b); AttendanceTab.CORRECTIONS -> inlineText(R.string.inline_corrections_d78d30b9); AttendanceTab.QUEUE -> inlineText(R.string.inline_sync_queue_afa23d78) }) }, enabled = !current.loading, modifier = Modifier.testTag("attendance-tab-${tab.name.lowercase()}")) }
                }
                if (current.tab !in listOf(AttendanceTab.CLOCK, AttendanceTab.QUEUE)) AttendanceScope(current, controller)
                when (current.tab) {
                    AttendanceTab.CLOCK -> AttendanceClock(current, controller) { explainLocation = it }
                    AttendanceTab.QUEUE -> AttendanceQueue(current, controller)
                    AttendanceTab.EVENTS -> LazyColumn(Modifier.testTag("attendance-events"), contentPadding = PaddingValues(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        if (current.personId == null) item { Notice(inlineText(R.string.inline_choose_a_person_from_your_authorized_scope_94ac3797)) }
                        if (current.events.items.isEmpty()) item { WorkspaceEmptyCard(inlineText(R.string.inline_no_matching_evidence_1c75eda7)) }
                        items(current.events.items, key = { it.id }) { event -> Card(Modifier.fillMaxWidth()) { Column(Modifier.padding(16.dp)) { Text("${event.personName} · ${attendanceLabel(event.kind)}"); Text(event.businessDate + " · " + event.siteName); Text(attendanceLabel(event.source)); Text(attendanceLabel(event.disposition)); if (event.canOpen) TextButton(onClick = { controller.detail(event.id) }, enabled = !current.loading, modifier = Modifier.testTag("attendance-open-${event.id}")) { Text(inlineText(R.string.inline_original_effective_details_bb360f0a)) } } } }
                        item { AttendancePager(current.events.page, current.events.pageSize, current.events.total, current.loading, controller::page) }
                    }
                    AttendanceTab.DAYS -> LazyColumn(Modifier.testTag("attendance-days"), contentPadding = PaddingValues(20.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (current.days == null && !current.loading && current.configuration?.canReadTeam == true && current.personId == null) item { Text(inlineText(R.string.inline_choose_a_person_to_read_the_month_28c31be0)) }
                        items(current.days?.days ?: emptyList(), key = { it.businessDate }) { day -> OutlinedButton(onClick = { controller.selectDay(day) }, enabled = !current.loading && day.status != "outside_scope", modifier = Modifier.fillMaxWidth().testTag("attendance-day-${day.businessDate}")) { Column(Modifier.fillMaxWidth()) { Text(day.businessDate); Text(attendanceLabel(day.status)); Text(inlineText(R.string.inline_observed_minutes_da21e9e8) + (day.actualMinutes?.toString() ?: "—")); day.anomalyCodes.forEach { Text(attendanceLabel(it)) } } } }
                    }
                    AttendanceTab.CORRECTIONS -> AttendanceCorrections(current, controller)
                }
            }
        }
    } }
}

@Composable private fun AttendanceScope(state: AttendanceViewState, controller: AttendanceController) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), horizontalArrangement = Arrangement.SpaceBetween) {
        TextButton(onClick = { controller.selectMonth(YearMonth.parse(state.month).minusMonths(1).toString()) }, enabled = !state.loading) { Text("‹") }
        Text(state.month, modifier = Modifier.padding(top = 12.dp))
        TextButton(onClick = { controller.selectMonth(YearMonth.parse(state.month).plusMonths(1).toString()) }, enabled = !state.loading) { Text("›") }
    }
    if (state.configuration?.canReadTeam == true) {
        var expanded by remember { mutableStateOf(false) }
        var search by remember(state.peopleSearch) { mutableStateOf(state.peopleSearch) }
        Row(Modifier.padding(horizontal = 16.dp)) {
            OutlinedTextField(search, { search = it }, label = { Text(inlineText(R.string.inline_person_search_71b2b3d3)) }, modifier = Modifier.weight(1f), singleLine = true)
            TextButton(onClick = { controller.peoplePage(1, search); expanded = true }, enabled = !state.loading) { Text(inlineText(R.string.inline_find_2fb93bdf)) }
            TextButton(onClick = { expanded = true }) { Text(inlineText(R.string.inline_choose_9c299238)) }
        }
        if (expanded) AlertDialog(onDismissRequest = { expanded = false }, title = { Text(inlineText(R.string.inline_authorized_people_2711eeed)) }, text = { Column {
            state.people.items.forEach { person -> TextButton(onClick = { controller.selectPerson(person.id); expanded = false }) { Text("${person.name} · ${person.personCode}") } }
            AttendancePager(state.people.page, state.people.pageSize, state.people.total, state.loading) { controller.peoplePage(it, search) }
        } }, confirmButton = { TextButton(onClick = { expanded = false }) { Text(inlineText(R.string.inline_close_6cf4a777)) } })
    }
}

@Composable private fun AttendanceClock(state: AttendanceViewState, controller: AttendanceController, record: (String) -> Unit) {
    val config = state.configuration
    val clock = localAttendanceClock(config?.openClock, state.queue)
    LazyColumn(Modifier.testTag("attendance-clock"), contentPadding = PaddingValues(20.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        item { Text(inlineText(R.string.inline_manual_clocking_identity_is_not_face_verif_836b1004), style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant) }
        item { WorkspaceFeatureHeader(if (clock == null) inlineText(R.string.inline_no_current_open_work_session_def13a98) else attendanceLabel(if (clock.onBreak) "on_break" else "working"), WorkspaceIcons.Attendance, WorkspaceAccent.SLATE, R.drawable.hr_attendance_v16); if (clock?.pending == true) Notice(inlineText(R.string.inline_this_is_a_local_pending_projection_not_ser_257f9605)) }
        if (config?.canRecordOwn != true || !config.manualEnabled) item { Notice(inlineText(R.string.inline_manual_clocking_is_unavailable_for_this_me_4c42dadd)) }
        else {
            if (clock == null) item {
                Text(inlineText(R.string.inline_assigned_site_9f81025e))
                state.sites.items.forEach { site -> FilterChip(selected = state.siteId == site.id, onClick = { controller.selectSite(site.id) }, label = { Text(site.name) }, enabled = !state.loading) }
                AttendancePager(state.sites.page, state.sites.pageSize, state.sites.total, state.loading, controller::sitePage)
            } else item { Text(state.sites.items.find { it.id == clock.siteId }?.name ?: config.openClock?.siteName ?: clock.siteId) }
            val selected = state.sites.items.find { it.id == (clock?.siteId ?: state.siteId) }
            selected?.fence?.let { fence -> item { Text("${fence.definition.name} · v${fence.revision}"); Text(attendanceLabel(fence.definition.mode)); Text(inlineText(R.string.inline_radius_maximum_accuracy_6b2aee8f) + "${fence.definition.radiusMeters} / ${fence.definition.maxAccuracyMeters} m") } }
            item { Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                val actions = (if (clock == null) listOf("clock_in") else if (clock.onBreak) listOf("break_end") else listOf("break_start", "clock_out")).filter { kind -> clock == null || clock.pending || when (kind) { "clock_out" -> config.openClock?.canClockOut == true; "break_start" -> config.openClock?.canStartBreak == true; "break_end" -> config.openClock?.canEndBreak == true; else -> true } }
                actions.forEach { kind -> Button(onClick = { record(kind) }, enabled = !state.loading && (clock != null || state.siteId.isNotBlank()), modifier = Modifier.fillMaxWidth().testTag("attendance-$kind")) { Text(attendanceLabel(kind)) } }
            } }
        }
        state.lastLocation?.let { location -> item { AttendanceLocationCard(location, precise = true) } }
        item { DetailSection(inlineText(R.string.inline_how_attendance_works_c345772f)) { Text(inlineText(R.string.inline_manual_evidence_and_gps_do_not_verify_iden_5635b285), style = MaterialTheme.typography.bodyMedium) } }
        item { TextButton(onClick = { controller.selectTab(AttendanceTab.QUEUE) }) { Text(inlineText(R.string.inline_view_device_queue_and_server_receipts_d3668207)) } }
    }
}

@Composable private fun AttendanceQueue(state: AttendanceViewState, controller: AttendanceController) {
    val zone = state.configuration?.timezone ?: "Asia/Singapore"
    LazyColumn(Modifier.testTag("attendance-queue"), contentPadding = PaddingValues(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item { Notice(inlineText(R.string.inline_only_this_server_account_company_and_emplo_f8de0a7d)); Button(onClick = controller::sync, enabled = !state.loading, modifier = Modifier.testTag("attendance-sync")) { Text(inlineText(R.string.inline_sync_now_bf05b831)) } }
        if (state.queue.isEmpty()) item { WorkspaceEmptyCard(inlineText(R.string.inline_no_local_evidence_37c798ff)) }
        items(state.queue.reversed(), key = { it.envelope.clientEventId }) { row -> val input = row.input(); val receipt = row.receiptValue()
            Card(Modifier.fillMaxWidth().testTag("attendance-queue-${input.clientEventId}")) { Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                Text(attendanceLabel(input.kind), style = MaterialTheme.typography.titleMedium)
                Text(attendanceTime(input.deviceCapturedAt, zone)); Text(input.clientEventId, style = MaterialTheme.typography.bodySmall)
                Text(attendanceLabel(row.state.name)); Text(attendanceLabel(if (row.envelope.transportMode == "live") "live_manual" else "offline_manual"))
                if (receipt != null) { Text(attendanceLabel(receipt.disposition)); Text(inlineText(R.string.inline_received_d2b97087) + attendanceTime(receipt.receivedAt, zone)); receipt.reasonCodes.forEach { Text(attendanceLabel(it)) }; receipt.eventId?.let { id -> if (!state.offline) TextButton(onClick = { controller.detail(id) }, enabled = !state.loading) { Text(inlineText(R.string.inline_open_server_evidence_621663c3)) } } }
                row.errorCode?.let { Text(attendanceLabel(it), color = MaterialTheme.colorScheme.error) }
            } }
        }
    }
}

@Composable internal fun AttendancePager(page: Int, pageSize: Int, total: Int, busy: Boolean, go: (Int) -> Unit) {
    if (total > pageSize || page > 1) Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
        TextButton(onClick = { go(page - 1) }, enabled = !busy && page > 1) { Text(inlineText(R.string.inline_previous_3438eb72)) }
        Text("$page / ${maxOf(1, (total + pageSize - 1) / pageSize)}", modifier = Modifier.padding(top = 12.dp))
        TextButton(onClick = { go(page + 1) }, enabled = !busy && page * pageSize < total) { Text(inlineText(R.string.inline_next_f9809aea)) }
    }
}
