package com.workpasshub.android.data.planning

import com.workpasshub.android.data.*
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.*
import java.time.LocalDate
import java.time.temporal.ChronoUnit

val planningJson = Json { ignoreUnknownKeys = true }

@Serializable data class PlanningLimits(val maxRangeDays: Int, val maxPageSize: Int)
@Serializable data class PlanningConfiguration(
    val companyId: String, val userId: String, val personId: String?, val timezone: String,
    val canManage: Boolean, val canReadTeam: Boolean, val measurementBasis: String, val limits: PlanningLimits,
)
@Serializable data class PlanningIssue(val code: String, val severity: String, val personId: String?, val businessDate: String?, val demandId: String?)
@Serializable data class PlanningDay(val date: String, val plannedNetMinutes: Int?, val status: String, val issueCodes: List<String>, val calendar: ScheduleCalendarDay? = null)
@Serializable data class PlanningWindow(
    val window: String, val startOn: String, val endOn: String, val plannedNetMinutes: Int?,
    val maximumNetMinutes: Int?, val overByMinutes: Int?, val complete: Boolean,
)
@Serializable data class PlanningActualWindow(val window: String, val metric: String, val startOn: String, val endOn: String, val actualMinutes: Int, val maximumMinutes: Int)
@Serializable data class PlanningActualUsage(
    val status: String, val policyId: String?, val policyRevision: Int?, val enforcementStage: String?,
    val countedStatuses: List<String>, val windows: List<PlanningActualWindow>, val observedAt: Long,
)
@Serializable data class PlanningForecast(
    val personId: String, val personName: String, val startOn: String, val endOn: String,
    val timezone: String, val measurementBasis: String, val snapshot: Boolean, val sourceCurrent: Boolean?,
    val plannedNetMinutes: Int?, val plannedOvertime: String, val days: List<PlanningDay>,
    val windows: List<PlanningWindow>, val actualUsage: PlanningActualUsage, val issues: List<PlanningIssue>,
)
@Serializable data class PlanningSourceRef(val recordType: String, val id: String, val version: Int)
@Serializable data class PlanningProfileDefinition(
    val minRestMinutes: Int, val maxConsecutiveDays: Int?, val maxNetMinutesPerDay: Int?,
    val maxNetMinutesPerWeek: Int?, val maxNetMinutesPerMonth: Int?, val weekStartsOn: Int,
)
@Serializable data class PlanningProfileReference(val id: String, val name: String, val revision: Int, val definition: PlanningProfileDefinition)
@Serializable data class PlanningChoice(
    val id: String, val demandId: String, val slot: Int, val personId: String, val personName: String,
    val businessDate: String, val siteId: String, val siteName: String, val shiftId: String, val shiftName: String,
    val shiftRevision: Int, val effectiveRule: ScheduleDayRule, val kind: String, val source: PlanningSourceRef?,
    val planItemId: String?, val currentLifecycle: String?, val currentlySelected: Boolean?, val canOpenRecord: Boolean,
) {
    val exactSource: PlanningSourceRef? get() = if (!canOpenRecord) null else planItemId?.let { PlanningSourceRef("plan_item", it, 0) } ?: source?.takeIf { it.recordType in listOf("assignment", "plan_item") }
}
@Serializable data class PlanningPublishedRun(
    val id: String, val name: String, val personId: String, val personName: String, val startOn: String, val endOn: String,
    val publishedAt: Long, val planId: String, val choices: List<PlanningChoice>, val forecast: PlanningForecast, val canOpenPlan: Boolean,
    val profileReference: PlanningProfileReference? = null,
)
@Serializable data class PlanningPublishedRunSummary(
    val id: String, val name: String, val personId: String, val personName: String, val startOn: String, val endOn: String,
    val publishedAt: Long, val planId: String, val canOpenPlan: Boolean,
)

private fun planningDateSpan(start: String, end: String, maximum: Int, firstYear: Int, lastYear: Int): Boolean = runCatching {
    val a = LocalDate.parse(start); val b = LocalDate.parse(end)
    a.year in firstYear..lastYear && b.year in firstYear..lastYear && ChronoUnit.DAYS.between(a, b) in 0L until maximum.toLong()
}.getOrDefault(false)
fun planningRange(start: String, end: String, maximum: Int = 31): Boolean = planningDateSpan(start,end,maximum,2000,2199)
/** A computed full week can extend beyond the permitted request years; it is not a new user-selected range. */
private fun planningWindowRange(start: String, end: String): Boolean = planningDateSpan(start,end,366,1999,2200)

/** Required nullable numbers stay required: an omitted, conflicting or malformed quantity never becomes zero. */
fun PlanningForecast.validate(person: String, start: String? = null, end: String? = null, saved: Boolean? = null) {
    require(personId == person && (start == null || startOn == start) && (end == null || endOn == end) && planningRange(startOn, endOn)) { "invalid_response" }
    require(measurementBasis == "local_clock_minutes" && plannedOvertime == "not_inferred" && (saved == null || snapshot == saved)) { "invalid_response" }
    require(plannedNetMinutes == null || plannedNetMinutes >= 0) { "invalid_response" }
    val length = ChronoUnit.DAYS.between(LocalDate.parse(startOn), LocalDate.parse(endOn)).toInt() + 1
    require(days.size == length && days.map { it.date }.distinct().size == length) { "invalid_response" }
    require(days.all { it.date in startOn..endOn && runCatching { LocalDate.parse(it.date) }.isSuccess && it.status in listOf("known", "unknown", "outside_scope") && if (it.status == "known") it.plannedNetMinutes != null && it.plannedNetMinutes >= 0 else it.plannedNetMinutes == null }) { "invalid_response" }
    if (days.any { it.status != "known" }) require(plannedNetMinutes == null) { "invalid_response" }
    require(windows.all { it.window in listOf("day", "week", "month") && planningWindowRange(it.startOn, it.endOn) && (it.plannedNetMinutes == null || it.plannedNetMinutes >= 0) && (it.maximumNetMinutes == null || it.maximumNetMinutes >= 0) && (it.overByMinutes == null || it.overByMinutes >= 0) && (it.complete || it.plannedNetMinutes == null) }) { "invalid_response" }
    require(issues.all { it.personId == null || it.personId == person }) { "invalid_response" }
    val actual = actualUsage
    require(actual.observedAt > 0) { "invalid_response" }
    require(actual.status in listOf("available", "not_configured", "withheld")) { "invalid_response" }
    if (actual.status != "available") require(actual.windows.isEmpty()) { "invalid_response" }
    require(actual.windows.all { it.actualMinutes >= 0 && it.maximumMinutes >= 0 && planningWindowRange(it.startOn, it.endOn) }) { "invalid_response" }
}
fun PlanningPublishedRun.validate(person: String, expectedId: String? = null) {
    require(id.isNotBlank() && (expectedId == null || id == expectedId) && personId == person && publishedAt > 0 && planningRange(startOn, endOn)) { "invalid_response" }
    forecast.validate(person, startOn, endOn, true)
    require(choices.all { it.personId == person && it.businessDate in startOn..endOn && it.shiftRevision > 0 && it.slot >= 0 }) { "invalid_response" }
}
suspend inline fun <reified T> WorkPassApi.planningRead(company: String, view: String, params: Map<String, String?> = emptyMap()): T =
    planningJson.decodeFromJsonElement(request("api/hr/roster-planning", query = mapOf("companyId" to company, "view" to view) + params))
suspend fun WorkPassApi.planningConfiguration(company: String): PlanningConfiguration = planningRead(company, "configuration")
suspend fun WorkPassApi.planningForecast(company: String, person: String, start: String, end: String): PlanningForecast =
    planningRead(company, "forecast", mapOf("personId" to person, "startOn" to start, "endOn" to end))
suspend fun WorkPassApi.planningPublishedRuns(company: String, person: String, start: String, end: String, page: Int): Page<PlanningPublishedRunSummary> =
    planningRead(company, "publishedRuns", mapOf("personId" to person, "startOn" to start, "endOn" to end, "page" to "$page", "pageSize" to "20"))
suspend fun WorkPassApi.planningPublishedRun(company: String, person: String, id: String): PlanningPublishedRun =
    planningRead(company, "publishedRun", mapOf("personId" to person, "id" to id))
