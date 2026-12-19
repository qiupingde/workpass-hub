package com.workpasshub.android.data.holiday

import com.workpasshub.android.data.Page
import com.workpasshub.android.data.WorkPassApi
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.decodeFromJsonElement
import java.time.LocalDate

val holidayJson = Json { ignoreUnknownKeys = true }

@Serializable data class HolidayLimits(val maxPageSize: Int, val maxRangeDays: Int, val maxAffectedDates: Int)
@Serializable data class HolidayComponentRule(val key: String?, val configured: Boolean)
@Serializable data class HolidayConfiguration(
    val companyId: String, val personId: String?, val timezone: String,
    val canManage: Boolean, val canReadOwn: Boolean, val componentRule: HolidayComponentRule,
    val limits: HolidayLimits,
)
@Serializable data class HolidayOccurrence(
    val id: String, val version: Int, val originalOn: String, val status: String,
    val calendarVersion: Int, val canSelect: Boolean, val unavailableCodes: List<String>,
)
@Serializable data class HolidaySource(
    val occurrenceId: String?, val occurrenceVersion: Int?, val originalOn: String, val observedOn: String,
    val kind: String, val observanceId: String?, val observanceVersion: Int?, val canOpenRecord: Boolean,
) {
    fun validate() {
        require(holidayDate(originalOn) && holidayDate(observedOn)) { "invalid_response" }
        require((occurrenceId == null) == (occurrenceVersion == null)) { "invalid_response" }
        require(occurrenceVersion == null || occurrenceVersion > 0) { "invalid_response" }
        if (kind == "personal_observance") require(!observanceId.isNullOrBlank() && observanceVersion != null && observanceVersion > 0) { "invalid_response" }
        if (canOpenRecord) require(!observanceId.isNullOrBlank()) { "invalid_response" }
    }
}
@Serializable data class PersonalCalendarDay(
    val date: String, val timezone: String, val holiday: Boolean?, val workingOverride: Boolean?,
    val classification: String, val sources: List<HolidaySource>, val reasonCodes: List<String>,
) {
    fun validate() {
        require(holidayDate(date) && timezone.isNotBlank()) { "invalid_response" }
        sources.forEach { it.validate() }
        when (classification) {
            "ordinary" -> require(holiday == false && workingOverride == false) { "invalid_response" }
            "public_holiday" -> require(holiday == true && workingOverride == false) { "invalid_response" }
            "working_override" -> require(holiday == false && workingOverride == true) { "invalid_response" }
            "conflict" -> require(holiday == null && workingOverride == null) { "invalid_response" }
            else -> require(holiday == null && workingOverride == null) { "invalid_response" }
        }
    }
}
@Serializable data class LeaveDayExplanation(
    val date: String, val chargeStatus: String, val reasonCodes: List<String>, val calendar: PersonalCalendarDay,
) {
    fun validate() { require(date == calendar.date) { "invalid_response" }; calendar.validate() }
}
@Serializable data class HolidaySummary(
    val id: String, val version: Int, val personId: String, val personName: String, val status: String,
    val occurrence: HolidayOccurrence, val observedOn: String, val confirmedAt: Long?, val cancelledAt: Long?,
    val sourceCurrent: Boolean?, val canOpenRecord: Boolean,
) {
    fun validate(person: String) {
        require(id.isNotBlank() && version > 0 && personId == person && confirmedAt != null && confirmedAt > 0) { "invalid_response" }
        require(status in listOf("confirmed", "cancelled", "superseded") && holidayDate(observedOn) && holidayDate(occurrence.originalOn)) { "invalid_response" }
        require(sourceCurrent == null) { "invalid_response" }
    }
}
@Serializable data class HolidayActor(val userId: String, val name: String)
@Serializable data class HolidayComponent(val configured: Boolean, val key: String?, val relation: String)
@Serializable data class HolidayDetail(
    val id: String, val version: Int, val personId: String, val personName: String, val status: String,
    val occurrence: HolidayOccurrence, val observedOn: String, val confirmedAt: Long?, val cancelledAt: Long?,
    val sourceCurrent: Boolean, val canOpenRecord: Boolean, val calendarVersion: Int, val employeeNote: String,
    val managementReason: String?, val applicabilityBasis: String?, val confirmedBy: HolidayActor?, val cancelledBy: HolidayActor?,
    val cancellationReason: String?, val component: HolidayComponent, val replacesId: String?, val replacedById: String?,
    val canEdit: Boolean, val canPreview: Boolean, val canConfirm: Boolean, val canCancel: Boolean, val blockerCodes: List<String>,
) {
    fun validate(person: String, expectedId: String) {
        HolidaySummary(id, version, personId, personName, status, occurrence, observedOn, confirmedAt, cancelledAt, null, canOpenRecord).validate(person)
        require(id == expectedId && calendarVersion >= 0) { "invalid_response" }
    }
}
fun holidayDate(value: String): Boolean = runCatching { val date = LocalDate.parse(value); date.year in 2000..2199 && date.toString() == value }.getOrDefault(false)

suspend inline fun <reified T> WorkPassApi.holidayRead(company: String, view: String, params: Map<String, String?> = emptyMap()): T =
    holidayJson.decodeFromJsonElement(request("api/hr/holiday-observances", query = mapOf("companyId" to company, "view" to view) + params))
suspend fun WorkPassApi.holidayConfiguration(company: String): HolidayConfiguration = holidayRead(company, "configuration")
suspend fun WorkPassApi.holidayObservances(company: String, start: String, end: String, status: String, page: Int): Page<HolidaySummary> =
    holidayRead(company, "observances", mapOf("scope" to "mine", "from" to start, "to" to end, "status" to status.takeIf { it.isNotEmpty() }, "page" to "$page", "pageSize" to "20"))
suspend fun WorkPassApi.holidayObservance(company: String, id: String): HolidayDetail = holidayRead(company, "observance", mapOf("id" to id))
suspend fun WorkPassApi.holidayDays(company: String, start: String, end: String): List<PersonalCalendarDay> = holidayRead(company, "days", mapOf("from" to start, "to" to end))
