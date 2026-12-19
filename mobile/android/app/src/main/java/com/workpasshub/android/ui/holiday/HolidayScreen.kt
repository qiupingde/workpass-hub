package com.workpasshub.android.ui.holiday

import com.workpasshub.android.R
import com.workpasshub.android.i18n.inlineText

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.workpasshub.android.data.holiday.*
import com.workpasshub.android.ui.*
import java.time.YearMonth

@Composable internal fun holidayLabel(code: String): String = when (code) {
    "ordinary", "ordinary_calendar_date" -> inlineText(R.string.inline_ordinary_calendar_day_e37c1cb8)
    "public_holiday" -> inlineText(R.string.inline_public_holiday_67d55311)
    "company_public_holiday" -> inlineText(R.string.inline_company_public_holiday_b3ca12be)
    "working_override", "company_working_override" -> inlineText(R.string.inline_company_working_day_override_7f11ceb4)
    "holiday_moved_to_personal_date" -> inlineText(R.string.inline_this_public_holiday_is_observed_on_your_su_c89be6af)
    "personal_holiday_observed" -> inlineText(R.string.inline_personal_substituted_public_holiday_f61e38b3)
    "leave_working_day" -> inlineText(R.string.inline_this_working_date_is_counted_under_the_lea_340595b0)
    "leave_public_holiday_excluded" -> inlineText(R.string.inline_public_holiday_excluded_by_the_leave_polic_9ce39d96)
    "leave_non_working_day_excluded" -> inlineText(R.string.inline_non_working_date_excluded_by_the_leave_pol_e2d2dcc5)
    "holiday_occurrence_conflict", "holiday_observance_source_conflict", "holiday_observance_collision", "conflict" -> inlineText(R.string.inline_calendar_sources_conflict_contact_hr_0124c6cb)
    "holiday_target_already_public_holiday" -> inlineText(R.string.inline_the_selected_date_is_already_a_public_holi_a6090dd4)
    "holiday_target_working_override" -> inlineText(R.string.inline_the_selected_date_is_a_company_working_day_c0bec4dd)
    "included" -> inlineText(R.string.inline_included_in_this_leave_request_3f65e14a)
    "excluded" -> inlineText(R.string.inline_excluded_from_this_leave_request_ee9ad4a9)
    "unknown" -> inlineText(R.string.inline_not_determined_preview_again_or_contact_hr_316a645d)
    "confirmed" -> inlineText(R.string.inline_confirmed_e69f010d)
    "superseded" -> inlineText(R.string.inline_replaced_54a8f0af)
    "cancelled" -> inlineText(R.string.inline_cancelled_bf41d7d1)
    "unsupported" -> inlineText(R.string.inline_this_server_does_not_provide_personal_holi_92ec3578)
    "unavailable" -> inlineText(R.string.inline_this_information_is_no_longer_available_to_44bcd108)
    "network_error" -> inlineText(R.string.inline_connection_failed_check_your_connection_an_5084b1ce)
    "invalid_month" -> inlineText(R.string.inline_use_a_month_from_2000_01_to_2199_12_090dea2b)
    "invalid_response" -> inlineText(R.string.inline_the_server_returned_incomplete_calendar_in_e4b9cbe4)
    "request_failed" -> inlineText(R.string.inline_could_not_read_the_information_refresh_to_9d623b61)
    else -> inlineText(R.string.inline_additional_calendar_condition_contact_hr_f_3b94a09a)
}

@Composable internal fun HolidaySources(sources: List<HolidaySource>, onOpen: ((HolidaySource) -> Unit)? = null) {
    sources.forEach { source ->
        Text(if (source.kind == "personal_observance") inlineText(R.string.inline_original_public_holiday_ece3646f) + source.originalOn + inlineText(R.string.inline_observed_on_bd3a6b89) + source.observedOn else inlineText(R.string.inline_company_calendar_a3118d0e) + source.originalOn, style = MaterialTheme.typography.bodySmall)
        if (onOpen != null && source.kind == "personal_observance" && source.canOpenRecord && source.observanceId != null)
            TextButton(onClick = { onOpen(source) }, modifier = Modifier.testTag("holiday-source-${source.observanceId}")) { Text(inlineText(R.string.inline_read_confirmed_date_record_4a27173b)) }
    }
}
@Composable internal fun PersonalDayCard(day: PersonalCalendarDay, onOpen: ((HolidaySource) -> Unit)? = null) {
    Card { Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(day.date, style = MaterialTheme.typography.titleMedium)
        Text(holidayLabel(day.classification), Modifier.testTag("holiday-classification-${day.date}"))
        day.reasonCodes.distinct().forEach { Text(holidayLabel(it), style = MaterialTheme.typography.bodySmall) }
        HolidaySources(day.sources, onOpen)
    } }
}
@Composable internal fun LeaveDayExplanations(days: List<LeaveDayExplanation>, saved: Boolean, onOpen: ((HolidaySource) -> Unit)? = null) {
    if (days.isEmpty()) return
    Text(if (saved) inlineText(R.string.inline_date_basis_saved_with_this_request_607aa75a) else inlineText(R.string.inline_how_each_requested_date_is_counted_fe6bd632), style = MaterialTheme.typography.titleSmall)
    days.forEach { day -> Column(Modifier.fillMaxWidth().testTag("leave-day-${day.date}"), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text("${day.date} · ${holidayLabel(day.chargeStatus)}")
        Text(holidayLabel(day.calendar.classification), style = MaterialTheme.typography.bodySmall)
        (day.reasonCodes + day.calendar.reasonCodes).distinct().forEach { Text(holidayLabel(it), style = MaterialTheme.typography.bodySmall) }
        HolidaySources(day.calendar.sources, onOpen)
    } }
    if (saved) Text(inlineText(R.string.inline_these_are_the_saved_facts_not_today_s_cale_60562113), style = MaterialTheme.typography.bodySmall)
}

@Composable fun HolidayScreen(model: WorkPassViewModel) {
    val state by model.holidayController.state.collectAsStateWithLifecycle()
    val s = state ?: return; val c = model.holidayController
    val list = remember(s.view, s.month, s.status, s.history.page, s.detailId) { LazyListState() }
    BackHandler(onBack = c::back)
    if (s.error != null) AlertDialog(onDismissRequest = c::dismissError, title = { Text(inlineText(R.string.inline_read_failed_bfbc3fb1)) }, text = { Text(holidayLabel(s.error!!)) }, confirmButton = { TextButton(onClick = c::dismissError, modifier = Modifier.testTag("holiday-error-close")) { Text(inlineText(R.string.inline_close_6cf4a777)) } })
    Surface { Column(Modifier.fillMaxSize().safeDrawingPadding()) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp), horizontalArrangement = Arrangement.SpaceBetween) {
            TextButton(onClick = c::back, modifier = Modifier.testTag("holiday-back")) { Text(inlineText(R.string.inline_back_5db5cac5)) }
            TextButton(onClick = c::refresh, enabled = !s.loading, modifier = Modifier.testTag("holiday-refresh")) { Text(inlineText(R.string.inline_refresh_cba212b1)) }
        }
        Column(Modifier.padding(horizontal = 20.dp)) { Text(inlineText(R.string.inline_my_public_holiday_dates_28286e8a), style = MaterialTheme.typography.headlineSmall); Text(s.companyName) }
        if (s.loading) LinearProgressIndicator(Modifier.fillMaxWidth().testTag("holiday-loading"))
        if (s.view != HolidayView.DETAIL) Row(Modifier.padding(horizontal = 20.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            FilterChip(s.view == HolidayView.CURRENT, c::current, enabled = !s.loading, label = { Text(inlineText(R.string.inline_current_calendar_b92d5d45)) }, modifier = Modifier.testTag("holiday-current"))
            FilterChip(s.view == HolidayView.HISTORY, { c.history() }, enabled = !s.loading, label = { Text(inlineText(R.string.inline_confirmed_history_116e101f)) }, modifier = Modifier.testTag("holiday-history"))
        }
        LazyColumn(Modifier.testTag("holiday-content"), state = list, contentPadding = PaddingValues(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            item { Notice(inlineText(R.string.inline_hr_confirms_the_applicable_dates_a_date_ch_15495c93)) }
            if (s.view != HolidayView.DETAIL) item { HolidayMonth(s, c) }
            if (s.unsupported) item { Notice(holidayLabel("unsupported")) }
            if (s.configuration != null && !s.configuration.canReadOwn) item { Notice(inlineText(R.string.inline_this_account_has_no_linked_personal_holida_3638cbcf)) }
            when (s.view) {
                HolidayView.CURRENT -> {
                    if (s.days.isNotEmpty()) item { Text(inlineText(R.string.inline_calendar_classification_is_separate_from_y_3b4ee5af), style = MaterialTheme.typography.bodySmall) }
                    items(s.days, key = { it.date }) { day -> PersonalDayCard(day) { c.openSource(it, s.identity.membership?.personId) } }
                }
                HolidayView.HISTORY -> {
                    item { Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        listOf("", "confirmed", "superseded", "cancelled").forEach { status -> FilterChip(s.status == status, { c.history(status = status) }, enabled = !s.loading, label = { Text(if (status.isEmpty()) inlineText(R.string.inline_all_confirmed_history_597fa9f7) else holidayLabel(status)) }, modifier = Modifier.testTag("holiday-filter-${status.ifEmpty { "all" }}")) }
                    } }
                    item { Text(inlineText(R.string.inline_the_original_or_substituted_date_falls_in_45eef947), style = MaterialTheme.typography.bodySmall) }
                    if (!s.loading && s.configuration?.canReadOwn == true && s.history.items.isEmpty()) item { WorkspaceEmptyCard(inlineText(R.string.inline_no_confirmed_records_in_this_month_e6c1cc5a)) }
                    items(s.history.items, key = { it.id }) { row -> Card { Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text("${row.occurrence.originalOn} → ${row.observedOn}", style = MaterialTheme.typography.titleMedium); Text(holidayLabel(row.status))
                        if (row.canOpenRecord) TextButton(onClick = { c.openDetail(row) }, enabled = !s.loading, modifier = Modifier.testTag("holiday-record-${row.id}")) { Text(inlineText(R.string.inline_read_saved_details_75b37908)) }
                    } } }
                    if (s.configuration?.canReadOwn == true) item { Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        TextButton(onClick = { c.history(s.history.page - 1) }, enabled = !s.loading && s.history.page > 1, modifier = Modifier.testTag("holiday-prev")) { Text(inlineText(R.string.inline_previous_3438eb72)) }
                        Text("${s.history.page} / ${maxOf(1, (s.history.total + s.history.pageSize - 1) / s.history.pageSize)}")
                        TextButton(onClick = { c.history(s.history.page + 1) }, enabled = !s.loading && s.history.page * s.history.pageSize < s.history.total, modifier = Modifier.testTag("holiday-next")) { Text(inlineText(R.string.inline_next_f9809aea)) }
                    } }
                }
                HolidayView.DETAIL -> s.detail?.let { row -> item { Card { Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text(inlineText(R.string.inline_saved_public_holiday_date_98b3865f), style = MaterialTheme.typography.titleLarge)
                    KeyValue(inlineText(R.string.inline_original_date_6dd2092f), row.occurrence.originalOn)
                    KeyValue(inlineText(R.string.inline_personal_observed_date_a3d0fbff), row.observedOn)
                    Text(holidayLabel(row.status), Modifier.testTag("holiday-detail-status"))
                    Text(if (row.sourceCurrent) inlineText(R.string.inline_sources_still_match_c85b6d0c) else inlineText(R.string.inline_sources_have_changed_the_saved_dates_remai_62165af3), Modifier.testTag("holiday-source-current"))
                    row.confirmedAt?.let { KeyValue(inlineText(R.string.inline_confirmed_at_762175ff), attendanceTime(it, s.configuration!!.timezone)) }
                    row.cancelledAt?.let { KeyValue(inlineText(R.string.inline_cancelled_at_84b80a0e), attendanceTime(it, s.configuration!!.timezone)) }
                    if (row.employeeNote.isNotBlank()) Text(row.employeeNote, Modifier.testTag("holiday-employee-note"))
                    Text(inlineText(R.string.inline_dates_and_calendar_version_below_were_save_e7ccbd69), style = MaterialTheme.typography.bodySmall)
                    KeyValue(inlineText(R.string.inline_saved_calendar_version_ccecfd62), row.calendarVersion.toString())
                    // Management reasons, actor identities, component keys and management capabilities are never rendered here.
                } } } }
            }
        }
    } }
}
@Composable private fun HolidayMonth(s: HolidayState, c: HolidayController) {
    var month by remember(s.month) { mutableStateOf(s.month) }
    Column {
        OutlinedTextField(month, { month = it }, enabled = !s.loading, label = { Text(inlineText(R.string.inline_month_yyyy_mm_c06a97d0)) }, singleLine = true, modifier = Modifier.fillMaxWidth().testTag("holiday-month"))
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            TextButton(onClick = { c.month(YearMonth.parse(s.month).minusMonths(1).toString()) }, enabled = !s.loading, modifier = Modifier.testTag("holiday-month-prev")) { Text(inlineText(R.string.inline_previous_month_30aeb79b)) }
            TextButton(onClick = { c.month(month.trim()) }, enabled = !s.loading, modifier = Modifier.testTag("holiday-month-apply")) { Text(inlineText(R.string.inline_read_month_b9414c18)) }
            TextButton(onClick = { c.month(YearMonth.parse(s.month).plusMonths(1).toString()) }, enabled = !s.loading, modifier = Modifier.testTag("holiday-month-next")) { Text(inlineText(R.string.inline_next_month_17ad55bd)) }
        }
    }
}
