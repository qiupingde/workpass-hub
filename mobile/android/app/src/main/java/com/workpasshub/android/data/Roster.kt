package com.workpasshub.android.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.*
import com.workpasshub.android.data.attendance.attendanceRead

val rosterJson = Json { ignoreUnknownKeys = true }

@Serializable data class RosterSelectedSource(
    val recordType: String, val id: String, val version: Int, val kind: String, val label: String,
    val labelTranslations: Map<String, String> = emptyMap(),
    val planId: String? = null, val planRevision: Int? = null, val assignmentId: String? = null,
    val shiftId: String? = null, val shiftRevision: Int? = null, val canOpenRecord: Boolean = false,
    val planningRunId: String? = null, val plannedSiteId: String? = null,
) { val mayOpen: Boolean get() = canOpenRecord && recordType in listOf("assignment", "plan_item") }
@Serializable data class RosterScheduleSource(
    val resolverVersion: String, val businessDate: String, val status: String,
    val unassignedReason: String? = null, val selected: RosterSelectedSource? = null,
    val highestCandidateCount: Int = 0, val shadowedCandidateCount: Int = 0, val semanticFingerprint: String? = null,
    val effectiveRule: ScheduleDayRule? = null,
)
@Serializable data class RosterDayControl(
    val version: Int, val locked: Boolean, val reason: String? = null, val protectionCodes: List<String> = emptyList(),
    val canLock: Boolean = false, val canUnlock: Boolean = false,
)
@Serializable data class RosterDay(
    val personId: String, val personName: String, val businessDate: String, val timezone: String,
    val scheduleSource: RosterScheduleSource, val dayControl: RosterDayControl,
    val rule: ScheduleDayRule? = null, val actualDates: List<String> = emptyList(),
    val candidates: List<RosterSelectedSource> = emptyList(), val latestSnapshotId: String? = null,
    val latestCalculationId: String? = null, val canReadHistory: Boolean = false,
    val calendar: List<ScheduleCalendarDay>? = null,
)
@Serializable data class RosterSourceDetail(
    val personId: String, val businessDate: String, val source: RosterSelectedSource, val lifecycle: String,
    val rule: ScheduleDayRule? = null, val reason: String? = null, val publishedAt: Long? = null,
)
@Serializable data class RosterHistoryEntry(
    val id: String, val type: String, val personId: String, val businessDate: String, val createdAt: Long,
    val canOpenRecord: Boolean = false,
)
@Serializable data class ScheduleSnapshot(
    val id: String, val personId: String, val personName: String, val businessDate: String,
    val createdAt: Long, val status: String, val preview: SchedulePreview,
)

suspend inline fun <reified T> WorkPassApi.rosterRead(company: String, view: String, params: Map<String,String?>): T =
    rosterJson.decodeFromJsonElement(request("api/hr/roster", query=mapOf("companyId" to company,"view" to view)+params))
suspend fun WorkPassApi.rosterDay(company: String, person: String, date: String): RosterDay =
    rosterRead(company,"day",mapOf("personId" to person,"businessDate" to date))
suspend fun WorkPassApi.rosterSource(company: String, person: String, date: String, type: String, id: String): RosterSourceDetail {
    require(type in listOf("assignment","plan_item")) { "invalid_response" }
    return rosterRead(company,"source",mapOf("personId" to person,"businessDate" to date,"recordType" to type,"id" to id))
}
suspend fun WorkPassApi.rosterHistory(company: String, person: String, date: String, page: Int = 1): Page<RosterHistoryEntry> =
    rosterRead(company,"history",mapOf("personId" to person,"businessDate" to date,"page" to "$page","pageSize" to "20"))
suspend fun WorkPassApi.scheduleSnapshot(company: String, person: String, id: String): ScheduleSnapshot? {
    // The exact target defines its historical dates; never attach the currently displayed month.
    val result: Page<ScheduleSnapshot> = rosterJson.decodeFromJsonElement(request("api/hr/scheduling",query=mapOf("companyId" to company,"view" to "snapshots","personId" to person,"id" to id,"pageSize" to "1")))
    require(result.items.size<=1 && result.items.all { it.id==id && it.personId==person }) { "invalid_response" }
    return result.items.singleOrNull()
}

/** Adapt only the evidence label; retain the exact optional saved roster source and control metadata. */
fun attendanceSchedulePreview(value: JsonObject): SchedulePreview {
    val source=value.getValue("source").jsonObject
    return rosterJson.decodeFromJsonElement(JsonObject(value+("source" to JsonObject(source+("kind" to JsonPrimitive("attendance_evidence"))))))
}

/** The fallback belongs to the saved preview itself, never today's shift configuration. */
fun SchedulePreview.effectiveRosterRule(): ScheduleDayRule? {
    if (source.scheduleSource != null && source.scheduleSource.status != "scheduled") return null
    return source.scheduleSource?.effectiveRule ?: shift?.definition?.days?.singleOrNull {
        it.weekday == java.time.LocalDate.parse(businessDate).dayOfWeek.value
    }
}

/** Historical exact reads preserve saved evidence and use the returned current capabilities. */
suspend fun WorkPassApi.attendanceSavedCalculation(company: String, person: String, date: String, id: String): JsonObject {
    val value: JsonObject = attendanceRead(company, "calculation", mapOf("id" to id))
    require(value["id"]?.jsonPrimitive?.content == id && value["personId"]?.jsonPrimitive?.content == person && value["businessDate"]?.jsonPrimitive?.content == date) { "invalid_response" }
    attendanceSchedulePreview(value)
    return value
}
