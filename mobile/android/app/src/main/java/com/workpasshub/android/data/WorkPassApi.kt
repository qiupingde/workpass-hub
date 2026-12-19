package com.workpasshub.android.data

import com.workpasshub.android.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.*
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.CookieJar
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import com.workpasshub.android.i18n.AppLanguageRuntime
import java.util.concurrent.TimeUnit

class ApiException(message: String, val status: Int = 0, val reasonCode: String? = null, val retryAfter: String? = null, val responseLanguage: String? = null) : IOException(message.take(MESSAGE_LIMIT)) {
    companion object { const val MESSAGE_LIMIT = 2000 }
}

class WorkPassApi private constructor(address: String, debug: Boolean, private val cookies: CookieJar, private val languageTag: () -> String) {
    constructor(store: SessionStore, address: String, debug: Boolean) : this(address, debug, PersistentCookieJar(store, ServerAddress.parse(address, debug)), AppLanguageRuntime::currentTag)
    internal constructor(address: String, cookieJar: CookieJar, languageTag: () -> String = AppLanguageRuntime::currentTag) : this(address, true, cookieJar, languageTag)
    val server = ServerAddress.parse(address, debug)
    private val json = Json { ignoreUnknownKeys = true; coerceInputValues = true }
    private val client = OkHttpClient.Builder().cookieJar(cookies)
        .connectTimeout(15, TimeUnit.SECONDS).readTimeout(60, TimeUnit.SECONDS)
        .callTimeout(75, TimeUnit.SECONDS).followRedirects(false).followSslRedirects(false).build()
    private val noRetryClient = client.newBuilder().retryOnConnectionFailure(false).build()

    suspend fun signIn(email: String, password: String) {
        request("api/auth/sign-in/email", buildJsonObject { put("email", email.trim()); put("password", password); put("rememberMe", true) }, raw = true)
    }
    suspend fun searchLoginCompanies(search: String): LoginCompanies = decode(request("api/hr/mobile/companies", query = mapOf("search" to search.trim())))
    suspend fun signInEmployee(companyId: String, employeeNumber: String, password: String): EmployeeLoginResult = decode(request("api/hr/mobile/sign-in", buildJsonObject {
        put("companyId", companyId); put("employeeNumber", normalizedEmployeeNumber(employeeNumber)); put("password", password)
    }))
    suspend fun changeEmployeePassword(currentPassword: String, newPassword: String, companyId: String? = null): EmployeeLoginResult = decode(request("api/hr/mobile/change-password", buildJsonObject {
        put("currentPassword", currentPassword); put("newPassword", newPassword)
        companyId?.let { put("companyId", it) }
    }))
    suspend fun signOut() { request("api/auth/sign-out", buildJsonObject {}, raw = true); clearSession() }
    fun clearSession() { (cookies as? PersistentCookieJar)?.clear() }
    fun cancelRequests() { client.dispatcher.cancelAll() }
    private fun requireCurrentSession() {
        if ((cookies as? PersistentCookieJar)?.isCurrent() == false) throw kotlinx.coroutines.CancellationException("session_replaced")
    }
    /** Startup may remember the server after an intentional sign-out, without a session to restore. */
    fun hasStoredCookies(): Boolean = cookies.loadForRequest(server).isNotEmpty()

    suspend fun bootstrap(companyId: String? = null): Bootstrap = decode(request("api/hr/mobile", query = mapOf("companyId" to companyId)))
    suspend fun ownWorkHistory(company: String, cursor: com.workpasshub.android.data.profile.ContactCursor? = null): com.workpasshub.android.data.profile.WorkHistoryPage = decode(request("api/hr/profile-change", query = mapOf("companyId" to company, "scope" to "work-history", "limit" to "25", "cursorAt" to cursor?.createdAt?.toString(), "cursorId" to cursor?.id)))
    suspend fun ownFamily(company: String, cursor: com.workpasshub.android.data.profile.ContactCursor? = null): com.workpasshub.android.data.profile.FamilyPage = decode(request("api/hr/family", query = mapOf("companyId" to company, "view" to "mine", "limit" to "25", "cursorAt" to cursor?.createdAt?.toString(), "cursorId" to cursor?.id)))
    /** The candidate is absent on production and legacy servers; identities must match exactly. */
    suspend fun familyCorrectionAvailable(company: String, user: String, person: String): Boolean = familyCorrectionCapability(company, user, person, "capability")
    suspend fun familyCorrectionWriteAvailable(company: String, user: String, person: String): Boolean = familyCorrectionCapability(company, user, person, "write-capability")
    private suspend fun familyCorrectionCapability(company: String, user: String, person: String, view: String): Boolean {
        val value = try { request("api/hr/family-correction-candidate", query = mapOf("companyId" to company, "mode" to "self", "view" to view)) }
            catch (e: ApiException) { if (e.status == 404 || (view == "write-capability" && e.status == 400)) return false else throw e }
        val obj = value as? JsonObject ?: throw IOException("Invalid family capability")
        val marker = obj["version"] as? JsonPrimitive ?: throw IOException("Invalid family capability")
        fun str(key: String): String? = (obj[key] as? JsonPrimitive)?.let { if (it.isString) it.content else null }
        if (obj.keys != setOf("version", "companyId", "userId", "personId") || marker.isString || marker.intOrNull != 1 || str("companyId") != company || str("userId") != user || str("personId") != person) throw IOException("Invalid family capability")
        return true
    }
    suspend fun ownFamilyCorrections(company: String, status: String, cursor: com.workpasshub.android.data.profile.ContactCursor? = null): com.workpasshub.android.data.profile.FamilyCorrectionPage = decode(request("api/hr/family-correction-candidate", query = mapOf("companyId" to company, "mode" to "self", "view" to "list", "status" to status, "limit" to "20", "cursorAt" to cursor?.createdAt?.toString(), "cursorId" to cursor?.id)))
    suspend fun familyCorrectionCommand(company: String, action: String, data: JsonObject): JsonElement = request("api/hr/family-correction-candidate", buildJsonObject { put("companyId", company); put("action", action); put("data", data) }, retryConnection = false)
    suspend fun ownFamilyCorrectionDetail(company: String, id: String): com.workpasshub.android.data.profile.FamilyCorrectionDetail = decode(request("api/hr/family-correction-candidate", query = mapOf("companyId" to company, "mode" to "self", "view" to "detail", "id" to id)))
    suspend fun ownOrganization(company: String): com.workpasshub.android.data.profile.OwnOrganization = decode(request("api/hr/profile-change", query = mapOf("companyId" to company, "scope" to "organization")))
    suspend fun ownContactProfile(company: String): com.workpasshub.android.data.profile.ContactProfile = decode(request("api/hr/profile-change", query = mapOf("companyId" to company, "scope" to "current")))
    suspend fun ownContactChanges(company: String, cursorAt: Long? = null, cursorId: String? = null, requestId: String? = null): com.workpasshub.android.data.profile.ContactChangePage = decode(request("api/hr/profile-change", query = mapOf("companyId" to company, "scope" to "mine", "limit" to "25", "cursorAt" to cursorAt?.toString(), "cursorId" to cursorId, "id" to requestId)))
    suspend fun contactChangeCommand(company: String, action: String, data: JsonObject): JsonElement = request("api/hr/profile-change", buildJsonObject { put("companyId", company); put("action", action); put("data", data) })
    suspend fun people(company: String, date: String, search: String = "", page: Int = 1): Page<Person> = decode(request("api/hr/mobile/people", query = mapOf("companyId" to company, "date" to date, "search" to search, "page" to "$page", "pageSize" to "20")))
    suspend fun sites(company: String, date: String, page: Int = 1): Page<Site> = decode(request("api/hr/mobile/sites", query = mapOf("companyId" to company, "date" to date, "page" to "$page", "pageSize" to "50")))
    suspend fun timesheets(company: String, month: String, status: String = "", page: Int = 1): Page<Timesheet> = decode(request("api/hr/mobile/timesheets", query = mapOf("companyId" to company, "month" to month, "status" to status, "page" to "$page", "pageSize" to "20")))
    suspend fun payrolls(company: String, month: String, page: Int = 1): Page<Payroll> = decode(request("api/hr/mobile/payrolls", query = mapOf("companyId" to company, "month" to month, "page" to "$page", "pageSize" to "20")))
    suspend fun leaves(company: String, scope: String, status: String = "", page: Int = 1, pageSize: Int = 20, requestId: String? = null, rosterV2: Boolean = false): LeavePage {
        val value=request("api/hr/mobile/leave", query = mapOf("companyId" to company, "scope" to scope, "status" to status, "page" to "$page", "pageSize" to "$pageSize") + (requestId?.let { mapOf("id" to it) } ?: emptyMap()), rosterV2 = rosterV2)
        if (!rosterV2) requireFixedLeavePage(value)
        return decode<LeavePage>(value).also { if (rosterV2) it.validateRosterV2() else it.validateFixedOnly() }
    }
    suspend fun leaveCommand(company: String, action: String, data: JsonObject, rosterV2: Boolean = false): JsonElement = request("api/hr/mobile/leave", buildJsonObject { put("companyId", company); put("action", action); put("data", data) }, rosterV2 = rosterV2, retryConnection = action != "cancel")
    suspend fun leaveApprovalAvailability(company: String, requestId: String, version: Int): String {
        require(requestId.length in 1..100 && version > 0) { "invalid_request" }
        val obj = request("api/hr/mobile/leave", query = mapOf("companyId" to company, "view" to "approval-availability", "requestId" to requestId, "version" to "$version")) as? JsonObject ?: throw ApiException("invalid_response")
        val status = (obj["status"] as? JsonPrimitive)?.contentOrNull
        if (obj.keys != setOf("status") || status !in setOf("not_detected", "needs_attention", "unknown")) throw ApiException("invalid_response")
        return status!!
    }
    /** Discovery does not grant access; the command still checks current tenant and employee permissions. */
    suspend fun leaveWithdrawalRecoveryAvailable(company: String, user: String, person: String): Boolean {
        val value = try { request("api/hr/mobile/leave", query = mapOf("companyId" to company, "view" to "withdrawal-recovery-capability")) }
        catch (e: ApiException) { if (e.status in listOf(400, 404)) return false else throw e }
        val obj = value as? JsonObject ?: throw IOException("Invalid withdrawal capability")
        val marker = obj["withdrawalRecoveryVersion"] ?: return false
        val version = marker as? JsonPrimitive ?: throw IOException("Invalid withdrawal capability")
        if (version.isString || version.intOrNull != 1 || obj["companyId"]?.jsonPrimitive?.contentOrNull != company || obj["userId"]?.jsonPrimitive?.contentOrNull != user || obj["personId"]?.jsonPrimitive?.contentOrNull != person) throw IOException("Invalid withdrawal capability")
        return true
    }
    /** Advisory discovery only; the candidate endpoints enforce server-side access independently. */
    suspend fun reassignedLeaveAvailable(company: String): Boolean {
        val value = try { request("api/hr/leave-management", query = mapOf("companyId" to company, "view" to "reassignmentCandidate")) }
        catch (e: ApiException) { if (e.status in listOf(400, 404)) return false else throw e }
        val flag = (value as? JsonObject)?.get("available") as? JsonPrimitive ?: throw ApiException("invalid_response")
        if (flag.isString) throw ApiException("invalid_response")
        return flag.booleanOrNull ?: throw ApiException("invalid_response")
    }
    suspend fun reassignedLeaveInbox(company: String, expectedUserId: String, cursor: String? = null, requestId: String? = null): ReassignedLeavePage {
        require(requestId == null || (requestId.length in 1..100 && cursor == null)) { "invalid_request" }
        return decode<ReassignedLeavePage>(request("api/hr/mobile/leave", query = mapOf("companyId" to company, "view" to "reassignment-candidate", "cursor" to cursor, "id" to requestId), reassignmentV1 = true)).also {
            it.validate(expectedUserId)
            require(requestId == null || (it.nextCursor == null && it.items.all { row -> row.id == requestId })) { "invalid_response" }
        }
    }
    suspend fun reassignmentOwnerHistory(company: String, requestId: String): ReassignmentOwnerHistory =
        decode<ReassignmentOwnerHistory>(request("api/hr/leave-management", query = mapOf("companyId" to company, "view" to "reassignmentOwnerHistoryCandidate", "requestId" to requestId))).also { it.validate() }
    suspend fun reviewReassignedLeave(company: String, id: String, version: Int, decision: String, reason: String): JsonElement {
        require(id.length in 1..100 && version > 0 && decision in setOf("approved", "rejected") && reason.trim().length in 1..1000) { "invalid_request" }
        return request("api/hr/mobile/leave", buildJsonObject { put("companyId", company); put("action", "review"); put("data", buildJsonObject { put("id", id); put("version", version); put("decision", decision); put("reason", reason.trim()) }) }, reassignmentV1 = true)
    }
    suspend fun leaveConfiguration(company: String, rosterV2: Boolean = false): LeaveConfiguration = decode(request("api/hr/leave-management", query = mapOf("companyId" to company, "view" to "configuration"), rosterV2 = rosterV2))
    /** Explicit discovery; 400/404 from an old server falls back to the fixed format. */
    suspend fun leaveFormatCapabilities(company: String, expectedUserId: String? = null): LeaveFormatCapabilities {
        val response = try {
            request("api/hr/leave-management", query = mapOf("companyId" to company, "view" to "capabilities", "formats" to "fixed-v1,roster-v2")).jsonObject
        } catch (e: ApiException) {
            if (e.status in listOf(400, 404)) return LeaveFormatCapabilities(fixedAvailable = true, legacyFallback = true)
            throw e
        }
        val selected = (response["selectedFormat"] as? JsonPrimitive)?.contentOrNull
        val supported = (response["supportedFormats"] as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull }
            ?: throw IOException("Invalid leave capability response")
        if (selected != null && selected !in supported) throw IOException("Invalid leave capability response")
        if (selected != "roster-v2") {
            if (selected != "fixed-v1") throw IOException("Invalid leave capability response")
            return LeaveFormatCapabilities(fixedAvailable = true)
        }
        val flags=response["roster"] as? JsonObject ?: throw IOException("Invalid leave capability response")
        fun flag(name:String)=(flags[name] as? JsonPrimitive)?.booleanOrNull ?: throw IOException("Invalid leave capability response")
        val read=flag("read");val submit=flag("submit");val review=flag("review");val revocationReview=flags["revocationReview"]?.let { flag("revocationReview") } ?: false
        val companyId=(response["companyId"] as? JsonPrimitive)?.contentOrNull;val userId=(response["userId"] as? JsonPrimitive)?.contentOrNull
        val ids=(response["rosterPolicyIds"] as? JsonArray)?.map { (it as? JsonPrimitive)?.contentOrNull ?: throw IOException("Invalid leave capability response") } ?: throw IOException("Invalid leave capability response")
        if (!read || companyId != company || expectedUserId == null || userId != expectedUserId || ids.any{it.isBlank()} || ids.toSet().size != ids.size || (submit && ids.isEmpty())) throw IOException("Invalid leave capability response")
        return LeaveFormatCapabilities(fixedAvailable = "fixed-v1" in supported, rosterRead = true, rosterSubmit = submit, rosterReview = review, companyId = companyId, userId = userId, rosterPolicyIds = ids, rosterRevocationReview = revocationReview)
    }

    suspend fun leaveBalances(company: String, year: Int, rosterV2: Boolean = false): LeaveBalances = decode(request("api/hr/leave-management", query = mapOf("companyId" to company, "view" to "balances", "year" to "$year", "quotaSemantics" to "unlimited_v1"), rosterV2 = rosterV2))
    suspend fun leaveCalendar(company: String, month: String, leaveType: String = "", teamId: String = "", rosterV2: Boolean = false): LeaveCalendar {
        val value=request("api/hr/leave-management", query = buildMap {
            put("companyId", company); put("view", "calendar"); put("month", month)
            if (leaveType.isNotBlank()) put("leaveType", leaveType)
            if (teamId.isNotBlank()) put("teamId", teamId)
        }, rosterV2 = rosterV2)
        if (!rosterV2) requireFixedLeavePage(value)
        return decode<LeaveCalendar>(value).also { if (rosterV2) it.validateRosterV2() else it.validateFixedOnly() }
    }
    suspend fun previewLeave(company: String, draft: LeaveDraft, rosterV2: Boolean = false): LeavePreview {
        val value=request("api/hr/leave-management", query = mapOf("companyId" to company, "view" to "preview") + draft.applicationFields(), rosterV2 = rosterV2)
        if (!rosterV2) requireFixedLeaveObject(value)
        return decode(value)
    }
    suspend fun scheduleConfiguration(company: String): ScheduleConfiguration = decode(request("api/hr/scheduling", query = mapOf("companyId" to company, "view" to "configuration")))
    suspend fun schedulePeople(company: String, month: String, search: String = "", page: Int = 1): Page<SchedulePerson> = decode(request("api/hr/scheduling", query = mapOf("companyId" to company, "view" to "people", "month" to month, "search" to search, "page" to "$page", "pageSize" to "20")))
    suspend fun scheduleMonth(company: String, personId: String, month: String): ScheduleMonth = decode(request("api/hr/scheduling", query = mapOf("companyId" to company, "view" to "month", "personId" to personId, "month" to month)))
    suspend fun schedulePreview(company: String, draft: ScheduleDraft): SchedulePreview = decode(request("api/hr/scheduling", buildJsonObject { put("companyId", company); put("action", "preview"); put("data", draft.fields()) }))
    suspend fun conflicts(company: String, sourceType: String, sourceId: String, page: Int = 1): ConflictPage {
        require(sourceType in listOf("leave", "timesheet"))
        return decode(request("api/hr/leave-management", query = mapOf("companyId" to company, "view" to "conflicts", "sourceType" to sourceType, "sourceId" to sourceId, "page" to "$page", "pageSize" to "20")))
    }
    suspend fun conflictTimesheet(company: String, id: String): Timesheet? {
        val result: Page<Timesheet> = decode(request("api/hr/mobile/timesheets", query = mapOf("companyId" to company, "id" to id, "pageSize" to "1")))
        return result.items.singleOrNull()?.takeIf { it.id == id }
    }
    suspend fun conflictLeave(company: String, scope: String, id: String, rosterV2: Boolean = false): LeaveRequest? {
        require(scope in listOf("mine", "review"))
        val result = leaves(company, scope, pageSize = 1, requestId = id, rosterV2 = rosterV2)
        return result.items.singleOrNull()?.takeIf { it.id == id }
    }
    suspend fun inbox(company: String, filter: String = "all", page: Int = 1, rosterV2: Boolean = false): InboxPage = decode<InboxPage>(request("api/hr/mobile/inbox", query = mapOf("companyId" to company, "filter" to filter, "page" to "$page"), rosterV2 = rosterV2, profileNotices = true, reassignmentV1 = BuildConfig.DEBUG)).also { it.validateLeaveFormat(rosterV2) }
    suspend fun markRead(company: String, id: String, rosterV2: Boolean = false): JsonElement = request("api/hr/mobile/inbox", buildJsonObject { put("companyId", company); put("action", "mark_read"); put("id", id) }, rosterV2 = rosterV2, profileNotices = true, reassignmentV1 = BuildConfig.DEBUG)
    suspend fun command(company: String, action: String, data: JsonObject): JsonElement = request("api/hr/command", buildJsonObject { put("companyId", company); put("action", action); put("data", data) })
    suspend fun faceState(company: String): FaceState = decode(request("api/hr/face", query = mapOf("companyId" to company)))
    suspend fun faceSession(company: String, purpose: String, siteId: String?, attendanceEvidence: JsonObject? = null): FaceSession = decode(request("api/hr/face", buildJsonObject {
        put("companyId", company); put("action", "session"); put("purpose", purpose)
        siteId?.let { put("siteId", it) }
        if (purpose != "enroll" && attendanceEvidence != null) put("attendanceEvidence", attendanceEvidence)
    }))
    suspend fun withdrawFace(company: String, id: String, version: Int): JsonElement = request("api/hr/face", buildJsonObject {
        put("companyId", company); put("action", "withdraw"); put("id", id); put("version", version)
    })
    suspend fun submitFace(company: String, session: FaceSession, image: String, consent: Boolean, attendanceEvidence: JsonObject? = null): FaceResult = decode(request("api/hr/face", buildJsonObject {
        put("companyId", company); put("action", if (session.purpose == "enroll") "enroll" else "verify")
        put("sessionId", session.sessionId); put("imageBase64", image)
        if (session.purpose == "enroll") put("consent", consent)
        if (session.purpose != "enroll" && attendanceEvidence != null) put("attendanceEvidence", attendanceEvidence)
    }))

    suspend fun uploadAttendanceFile(company: String, personId: String, date: String, purpose: String, uploadId: String, filename: String, mime: String, bytes: ByteArray): com.workpasshub.android.data.attendance.AttendanceAttachment = withContext(Dispatchers.IO) {
        requireCurrentSession()
        require(bytes.isNotEmpty() && bytes.size <= 3145728 && mime in listOf("image/png", "image/jpeg", "application/pdf")) { "attendance_attachment_invalid" }
        val body = okhttp3.MultipartBody.Builder().setType(okhttp3.MultipartBody.FORM)
            .addFormDataPart("companyId", company).addFormDataPart("expectedPersonId", personId).addFormDataPart("businessDate", date)
            .addFormDataPart("purpose", purpose).addFormDataPart("clientUploadId", uploadId)
            .addFormDataPart("file", filename.take(120).replace(Regex("[\\r\\n\\\\/]"), "_"), bytes.toRequestBody(mime.toMediaType())).build()
        val response = client.newCall(Request.Builder().url(server.newBuilder().addPathSegments("api/hr/attendance-files").build())
            .header("Origin", server.toString().removeSuffix("/")).localized().post(body).build()).awaitText()
        requireCurrentSession()
        if (response.status !in 200..299) throw ApiException(runCatching { json.parseToJsonElement(response.body).jsonObject["message"]?.jsonPrimitive?.content }.getOrNull() ?: "request_failed", response.status, responseLanguage = response.language)
        val envelope = json.decodeFromString<ApiEnvelope>(response.body)
        if (envelope.code != 0) throw ApiException(envelope.message, response.status, responseLanguage = response.language)
        decode(requireNotNull(envelope.data))
    }
    suspend fun attendanceFile(company: String, id: String): ByteArray = withContext(Dispatchers.IO) {
        requireCurrentSession()
        val url = server.newBuilder().addPathSegments("api/hr/attendance-files").addQueryParameter("companyId", company).addQueryParameter("id", id).build()
        val response = client.newCall(Request.Builder().url(url).header("Origin", server.toString().removeSuffix("/")).localized().build()).awaitBytes(3145728)
        requireCurrentSession()
        if (response.status !in 200..299) throw ApiException("request_failed", response.status)
        response.body
    }

    /** Fresh, authenticated employee-only HTML. Never follow redirects or interpret an error as a document. */
    suspend fun employeePayslipHtml(company: String, id: String): String = withContext(Dispatchers.IO) {
        requireCurrentSession()
        val url = server.newBuilder().addPathSegments("api/hr/payslip").addQueryParameter("companyId", company).addQueryParameter("id", id).addQueryParameter("scope", "mine").build()
        val response = client.newCall(Request.Builder().url(url).header("Origin", server.toString().removeSuffix("/")).localized().build()).awaitBytes(1024 * 1024)
        requireCurrentSession()
        if (response.status !in 200..299) throw ApiException("payroll_print_unavailable", response.status)
        require(response.contentType?.substringBefore(';')?.trim()?.equals("text/html", true) == true) { "invalid_response" }
        val html = response.body.toString(Charsets.UTF_8)
        require(html.trimStart().startsWith("<!doctype html", ignoreCase = true)) { "invalid_response" }
        html
    }

    suspend fun leaveAttachments(company: String, requestId: String): List<LeaveAttachment> = decode(request("api/hr/leave-attachments", query = mapOf("companyId" to company, "requestId" to requestId)))
    suspend fun uploadLeaveAttachment(company: String, requestId: String, uploadId: String, filename: String, mime: String, bytes: ByteArray, medical: LeaveMedicalMetadata = LeaveMedicalMetadata()): LeaveAttachment = withContext(Dispatchers.IO) {
        requireCurrentSession()
        require(bytes.isNotEmpty() && bytes.size <= 3145728 && mime in listOf("image/png", "image/jpeg", "application/pdf")) { "attendance_attachment_invalid" }
        val builder = okhttp3.MultipartBody.Builder().setType(okhttp3.MultipartBody.FORM)
            .addFormDataPart("companyId", company).addFormDataPart("requestId", requestId).addFormDataPart("clientUploadId", uploadId)
        medical.certificateDate?.let { builder.addFormDataPart("certificateDate", it) }
        medical.certificateDays?.let { builder.addFormDataPart("certificateDays", it.toString()) }
        medical.clinic?.let { builder.addFormDataPart("clinic", it) }
        val body = builder.addFormDataPart("file", filename.take(120).replace(Regex("[\\r\\n\\\\/]"), "_"), bytes.toRequestBody(mime.toMediaType())).build()
        val response = client.newCall(Request.Builder().url(server.newBuilder().addPathSegments("api/hr/leave-attachments").build())
            .header("Origin", server.toString().removeSuffix("/")).localized().post(body).build()).awaitText()
        requireCurrentSession()
        if (response.status !in 200..299) throw ApiException("request_failed", response.status, responseLanguage = response.language)
        val envelope = json.decodeFromString<ApiEnvelope>(response.body)
        if (envelope.code != 0) throw ApiException(envelope.message, response.status, responseLanguage = response.language)
        decode(requireNotNull(envelope.data))
    }
    suspend fun leaveAttachmentFile(company: String, id: String): ByteArray = withContext(Dispatchers.IO) {
        requireCurrentSession()
        val url = server.newBuilder().addPathSegments("api/hr/leave-attachments").addQueryParameter("companyId", company).addQueryParameter("id", id).build()
        val response = client.newCall(Request.Builder().url(url).header("Origin", server.toString().removeSuffix("/")).localized().build()).awaitBytes(3145728)
        requireCurrentSession()
        if (response.status !in 200..299) throw ApiException("request_failed", response.status)
        response.body
    }

    suspend fun claims(company: String, view: String, params: Map<String, String?> = emptyMap()): JsonElement =
        request("api/hr/claims", query = mapOf("companyId" to company, "view" to view, "locale" to languageTag()) + params)
    suspend fun claimCommand(company: String, action: String, input: JsonObject): JsonObject =
        request("api/hr/claims", buildJsonObject { put("companyId", company); put("action", action); put("input", input) }).jsonObject
    suspend fun uploadClaimReceipt(company: String, requestId: String, uploadId: String, filename: String, mime: String, bytes: ByteArray): JsonObject = withContext(Dispatchers.IO) {
        requireCurrentSession()
        require(bytes.isNotEmpty() && bytes.size <= 3145728 && mime in listOf("image/png", "image/jpeg", "application/pdf"))
        val body = okhttp3.MultipartBody.Builder().setType(okhttp3.MultipartBody.FORM)
            .addFormDataPart("companyId", company).addFormDataPart("requestId", requestId).addFormDataPart("clientUploadId", uploadId)
            .addFormDataPart("file", filename.take(120).replace(Regex("[\\r\\n\\\\/]"), "_"), bytes.toRequestBody(mime.toMediaType())).build()
        val response = client.newCall(Request.Builder().url(server.newBuilder().addPathSegments("api/hr/claim-receipts").build())
            .header("Origin", server.toString().removeSuffix("/")).localized().post(body).build()).awaitText()
        requireCurrentSession()
        val envelope = runCatching { json.decodeFromString<ApiEnvelope>(response.body) }.getOrElse { throw ApiException("invalid_response", response.status) }
        if (response.status !in 200..299 || envelope.code != 0) throw ApiException(envelope.message.take(ApiException.MESSAGE_LIMIT), response.status, responseLanguage = response.language)
        requireNotNull(envelope.data).jsonObject
    }
    suspend fun unlinkedClaimUploads(company: String, requestId: String): List<JsonObject> {
        val rows = request("api/hr/claim-receipts", query = mapOf("companyId" to company, "requestId" to requestId, "view" to "unlinked")).jsonObject["items"]!!.jsonArray
        require(rows.size <= 20)
        return rows.map { entry -> entry.jsonObject.also { row ->
            require(runCatching { java.util.UUID.fromString(row["uploadToken"]!!.jsonPrimitive.content).toString() == row["uploadToken"]!!.jsonPrimitive.content }.getOrDefault(false))
            require(row["mimeType"]!!.jsonPrimitive.content in listOf("application/pdf", "image/png", "image/jpeg"))
            require(row["bytes"]!!.jsonPrimitive.long in 1..3145728 && row["createdAt"]!!.jsonPrimitive.long > 0)
        } }.also { require(it.map { row -> row["uploadToken"]!!.jsonPrimitive.content }.distinct().size == it.size) }
    }
    suspend fun claimReceiptFile(company: String, requestId: String, attachmentId: String): ByteArray = withContext(Dispatchers.IO) {
        requireCurrentSession()
        val url = server.newBuilder().addPathSegments("api/hr/claim-receipts").addQueryParameter("companyId", company).addQueryParameter("requestId", requestId).addQueryParameter("id", attachmentId).build()
        val result = client.newCall(Request.Builder().url(url).header("Origin", server.toString().removeSuffix("/")).localized().build()).awaitBytes(3145728)
        requireCurrentSession()
        if (result.status !in 200..299) throw ApiException("request_failed", result.status)
        result.body
    }

    suspend fun request(path: String, body: JsonObject? = null, query: Map<String, String?> = emptyMap(), raw: Boolean = false, rosterV2: Boolean = false, profileNotices: Boolean = false, reassignmentV1: Boolean = false, retryConnection: Boolean = true): JsonElement = withContext(Dispatchers.IO) {
        requireCurrentSession()
        val url = server.newBuilder().addPathSegments(path).apply { query.filterValues { !it.isNullOrBlank() }.forEach { (key, value) -> addQueryParameter(key, value) } }.build()
        val builder = Request.Builder().url(url).header("Accept", "application/json").localized()
            .header("Origin", server.toString().removeSuffix("/"))
        if (rosterV2) { builder.header("X-WorkPass-Leave-Format", "roster-v2"); builder.header("X-WorkPass-Leave-Year-Breakdown", "v1") }
        if (profileNotices) builder.header("X-WorkPass-Profile-Notices", "v1")
        if (reassignmentV1) builder.header("X-WorkPass-Leave-Reassignment", "v1")
        if (body != null) builder.post(body.toString().toRequestBody("application/json; charset=utf-8".toMediaType()))
        (if (retryConnection) client else noRetryClient).newCall(builder.build()).awaitText().let { response ->
            requireCurrentSession()
            val element = runCatching { json.parseToJsonElement(response.body) }.getOrElse { throw ApiException("invalid_response", response.status) }
            val error = (element as? JsonObject)?.get("message")?.jsonPrimitive?.contentOrNull
                ?: (element as? JsonObject)?.get("error")?.let { (it as? JsonObject)?.get("message")?.jsonPrimitive?.contentOrNull }
            val reason = (element as? JsonObject)?.get("reasonCode")?.jsonPrimitive?.contentOrNull
            if (response.status !in 200..299) throw ApiException(error?.take(ApiException.MESSAGE_LIMIT) ?: "request_failed", response.status, reason, response.retryAfter, response.language)
            if (raw) return@withContext element
            val envelope = json.decodeFromJsonElement<ApiEnvelope>(element)
            if (envelope.code != 0) throw ApiException(envelope.message.take(ApiException.MESSAGE_LIMIT), response.status, reason, response.retryAfter, response.language)
            envelope.data ?: JsonNull
        }
    }
    private fun Request.Builder.localized(): Request.Builder {
        // One snapshot per request, including uploads/downloads. Switching language does not
        // rebuild the client, cancel an in-flight operation, or replay a previous submission.
        val language = languageTag()
        return header("Accept-Language", language).header("X-Hr-Locale", language)
    }
    private inline fun <reified T> decode(element: JsonElement): T = json.decodeFromJsonElement(element)
}
