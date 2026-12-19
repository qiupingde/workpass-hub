package com.workpasshub.android.data.attendance

import com.workpasshub.android.data.Page
import com.workpasshub.android.data.WorkPassApi
import kotlinx.serialization.json.*

suspend inline fun <reified T> WorkPassApi.attendanceRead(company: String, view: String, params: Map<String, String?> = emptyMap()): T = attendanceJson.decodeFromJsonElement(request("api/hr/attendance", query = mapOf("companyId" to company, "view" to view) + params))
suspend fun WorkPassApi.attendanceCommand(company: String, action: String, data: JsonObject): JsonElement = request("api/hr/attendance", buildJsonObject { put("companyId", company); put("action", action); put("data", data) })
suspend fun WorkPassApi.attendanceConfiguration(company: String): AttendanceConfiguration = attendanceRead(company, "configuration")
suspend fun WorkPassApi.attendanceSites(company: String, date: String, personId: String? = null, page: Int = 1, id: String? = null): Page<AttendanceSite> = attendanceRead(company, "sites", mapOf("businessDate" to date, "personId" to personId, "id" to id, "page" to "$page", "pageSize" to "50"))
suspend fun WorkPassApi.attendanceRecord(company: String, event: JsonObject): AttendanceRecordResult = attendanceJson.decodeFromJsonElement(attendanceCommand(company, "event.record", event))
suspend fun WorkPassApi.attendanceSync(company: String, events: List<JsonObject>): AttendanceSyncResult = attendanceJson.decodeFromJsonElement(attendanceCommand(company, "event.sync", buildJsonObject { put("events", JsonArray(events)) }))
