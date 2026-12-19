package com.workpasshub.android.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.*
import java.time.LocalDate
import java.time.format.DateTimeFormatter

@Serializable data class ScheduleInterval(val startMinute: Int, val endMinute: Int)
@Serializable data class ScheduleDayRule(val weekday: Int, val dayType: String, val startMinute: Int? = null, val endMinute: Int? = null, val breaks: List<ScheduleInterval> = emptyList())
@Serializable data class ScheduleRounding(val minimumMinutes: Int, val roundingMinutes: Int, val rounding: String)
@Serializable data class ScheduleShiftDefinition(
    val code: String, val name: String, val enabled: Boolean, val validFrom: String, val validUntil: String? = null,
    val days: List<ScheduleDayRule>, val earlyOvertime: ScheduleRounding, val lateOvertime: ScheduleRounding,
    val restDay: ScheduleRounding, val publicHoliday: ScheduleRounding, val lateGraceMinutes: Int,
    val earlyLeaveGraceMinutes: Int, val graceMode: String, val maxWorkMinutes: Int? = null,
    val breakDeduction: String = "fixed_plus_actual",
)
@Serializable data class ScheduleShift(val id: String, val key: String, val revision: Int, val version: Int, val status: String, val isCurrent: Boolean, val definition: ScheduleShiftDefinition)
@Serializable data class SchedulePerson(val id: String, val name: String, val personCode: String)
@Serializable data class ScheduleCalendarSource(val source: String = "leave_calendar", val version: Int = 0, val configured: Boolean = false)
@Serializable data class ScheduleLimits(val maxBreaks: Int = 8, val maxObservedIntervals: Int = 16, val maxAssignmentDays: Int = 366, val maxPageSize: Int = 50)
@Serializable data class ScheduleConfiguration(
    val canManage: Boolean = false, val canReadTeam: Boolean = false, val personId: String? = null,
    val timezone: String, val calendar: ScheduleCalendarSource, val limits: ScheduleLimits = ScheduleLimits(),
) { val canRead: Boolean get() = personId != null || canReadTeam }
@Serializable data class ScheduleCalendarDay(
    val date: String, val holiday: Boolean = false, val holidayName: String? = null, val workingOverride: Boolean = false,
    val holidaySource: List<com.workpasshub.android.data.holiday.HolidaySource>? = null,
    val personalCalendarDay: com.workpasshub.android.data.holiday.PersonalCalendarDay? = null,
)
@Serializable data class ScheduleMonthDay(
    val businessDate: String, val status: String, val assignmentId: String? = null, val assignmentVersion: Int? = null,
    val shiftId: String? = null, val shiftName: String? = null, val shiftRevision: Int? = null,
    val rule: ScheduleDayRule? = null, val calendar: ScheduleCalendarDay, val snapshotId: String? = null,
    val scheduleSource: RosterScheduleSource? = null, val dayControl: RosterDayControl? = null,
)
@Serializable data class ScheduleMonth(val month: String, val personId: String, val personName: String, val timezone: String, val calendarVersion: Int, val days: List<ScheduleMonthDay>)
@Serializable data class ScheduleLeaveInterval(val id: String, val version: Int, val date: String, val startMinute: Int, val endMinute: Int)
@Serializable data class ScheduleTrace(val code: String, val minutes: Int? = null, val date: String? = null, val detail: String? = null)
@Serializable data class ScheduleBuckets(
    val normalMinutes: Int, val earlyOvertimeMinutes: Int, val lateOvertimeMinutes: Int,
    val restDayMinutes: Int, val publicHolidayMinutes: Int, val nonWorkingDayMinutes: Int,
    val unconfirmedEarlyMinutes: Int, val unconfirmedLateMinutes: Int, val breakMinutes: Int,
    val leaveOverlapMinutes: Int, val lateArrivalMinutes: Int, val earlyDepartureMinutes: Int,
)
@Serializable data class ScheduleSource(
    val kind: String, val assignmentId: String? = null, val assignmentVersion: Int? = null,
    val shiftId: String? = null, val shiftRevision: Int? = null, val calendarVersion: Int,
    val approvedLeave: List<ScheduleLeaveInterval> = emptyList(),
    val scheduleSource: RosterScheduleSource? = null, val dayControl: RosterDayControl? = null,
)
@Serializable data class SchedulePreview(
    val personId: String, val personName: String, val businessDate: String, val timezone: String,
    val status: String, val measurementBasis: String, val source: ScheduleSource,
    val plannedMinutes: Int? = null, val expectedMinutes: Int? = null, val observedMinutes: Int? = null,
    val netObservedMinutes: Int? = null, val roundingDeltaMinutes: Int? = null,
    val rawBuckets: ScheduleBuckets? = null, val buckets: ScheduleBuckets? = null,
    val trace: List<ScheduleTrace> = emptyList(), val blockers: List<String> = emptyList(), val warnings: List<String> = emptyList(),
    val calendar: List<ScheduleCalendarDay> = emptyList(), val shift: ScheduleShift? = null,
)

data class ScheduleDraft(
    val personId: String, val businessDate: String, val observed: List<ScheduleInterval> = emptyList(),
    val actualBreaks: List<ScheduleInterval> = emptyList(), val earlyOvertimeConfirmed: Boolean = false, val lateOvertimeConfirmed: Boolean = false,
) {
    fun fields() = buildJsonObject {
        put("personId", personId); put("businessDate", businessDate)
        fun intervals(values: List<ScheduleInterval>) = buildJsonArray { values.forEach { value -> add(buildJsonObject { put("startMinute", value.startMinute); put("endMinute", value.endMinute) }) } }
        put("observed", intervals(observed)); put("actualBreaks", intervals(actualBreaks))
        put("earlyOvertimeConfirmed", earlyOvertimeConfirmed); put("lateOvertimeConfirmed", lateOvertimeConfirmed)
    }
    fun validationError(maxIntervals: Int = 16): String? {
        if (personId.isBlank() || runCatching { LocalDate.parse(businessDate) }.isFailure) return "schedule_invalid_input"
        if (observed.size > maxIntervals || actualBreaks.size > maxIntervals) return "schedule_interval_limit"
        if ((observed + actualBreaks).any { it.startMinute !in 0..2879 || it.endMinute !in 1..2880 || it.endMinute <= it.startMinute }) return "schedule_invalid_interval"
        // Overlaps are intentional: the server unions intervals, never double-deducts breaks.
        return null
    }
}

fun scheduleMoment(businessDate: String, minute: Int): String = LocalDate.parse(businessDate)
    .atStartOfDay().plusMinutes(minute.toLong()).format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm"))
