package com.workpasshub.android.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId

@Serializable data class User(val id: String = "", val name: String = "", val email: String = "")
@Serializable data class Company(val id: String, val name: String, val timezone: String = "Asia/Singapore", val currency: String = "SGD")
@Serializable data class Membership(val id: String = "", val role: String = "", val personId: String? = null)
@Serializable data class Person(val id: String, val fullName: String, val personnelCode: String = "", val occupation: String = "", val status: String = "", val assignedSiteIds: List<String> = emptyList())
@Serializable data class Site(val id: String, val name: String, val address: String = "", val status: String = "")
@Serializable data class Capabilities(val canRecordTime: Boolean = false, val canReviewTime: Boolean = false, val canReadTime: Boolean = false, val canReadPeople: Boolean = false, val canReadSites: Boolean = false, val canReadOwnPayroll: Boolean = false, val canReadPayroll: Boolean = false, val canReadOwnOrganization: Boolean = false, val faceVerification: String = "unavailable")
@Serializable data class Bootstrap(
    val user: User = User(), val companies: List<Company> = emptyList(),
    val company: Company? = null, val membership: Membership? = null,
    val permissions: List<String> = emptyList(), val profile: Person? = null,
    val capabilities: Capabilities = Capabilities(), val summary: JsonObject? = null,
)
@Serializable data class Page<T>(val items: List<T> = emptyList(), val total: Int = 0, val page: Int = 1, val pageSize: Int = 20)
@Serializable data class Timesheet(
    val id: String, val personId: String, val siteId: String, val date: String,
    val personName: String = "", val personCode: String = "", val siteName: String = "",
    val startTime: String? = null, val endTime: String? = null, val breakMinutes: Int = 0,
    val normalMinutes: Int = 0, val otMinutes: Int = 0, val status: String = "draft",
    val remark: String = "", val reviewReason: String? = null, val version: Int = 1,
    val canEdit: Boolean = false, val canSubmit: Boolean = false, val canApprove: Boolean = false,
    val canReject: Boolean = false, val canVoid: Boolean = false,
)
@Serializable data class Payroll(
    val id: String, val personId: String = "", val personName: String = "", val period: String,
    val grossCents: Long = 0, val otherDeductionsCents: Long = 0, val allocatedCents: Long = 0,
    val netCents: Long, val unpaidCents: Long,
    val paidCents: Long = 0, val currency: String = "SGD", val status: String = "",
)

/** Pending commands retain their idempotency key until a response is known. */
data class TimeDraft(
    val id: String? = null, val version: Int? = null,
    val personId: String = "", val siteId: String = "", val date: String = singaporeToday(),
    val startTime: String = "08:00", val endTime: String = "17:00", val breakMinutes: String = "60",
    val normalMinutes: String = "480", val otMinutes: String = "0", val remark: String = "",
    val idempotencyKey: String = java.util.UUID.randomUUID().toString(),
)

fun singaporeToday(): String = LocalDate.now(ZoneId.of("Asia/Singapore")).toString()
fun singaporeMonth(): String = YearMonth.now(ZoneId.of("Asia/Singapore")).toString()

@Serializable data class ApiEnvelope(val code: Int = -1, val message: String = "", val data: JsonElement? = null)

@Serializable data class FaceCapabilities(val configured: Boolean = false, val recognitionReady: Boolean = false, val livenessAvailable: Boolean = false, val requireLiveness: Boolean? = null)
@Serializable data class FaceProfile(val id: String, val status: String, val version: Int = 1, val reviewReason: String? = null, val enrolledAt: Long? = null)
@Serializable data class OpenClock(val id: String, val siteId: String, val startedAt: Long)
@Serializable data class ClockState(val openSession: OpenClock? = null)
@Serializable data class FaceState(val capabilities: FaceCapabilities = FaceCapabilities(), val profile: FaceProfile? = null, val clock: ClockState = ClockState(), val recentPunches: List<JsonObject> = emptyList())
@Serializable data class FaceSession(val sessionId: String, val expiresAt: Long, val purpose: String)
@Serializable data class FaceResult(val accepted: Boolean = false, val matched: Boolean = false, val profile: FaceProfile? = null, val clock: ClockState? = null, val liveness: JsonObject? = null, val identityVerification: JsonObject? = null, val attendance: com.workpasshub.android.data.attendance.AttendanceRecordResult? = null)
