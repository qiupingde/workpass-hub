package com.workpasshub.android.ui

import android.app.Application
import android.util.Base64
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.workpasshub.android.BuildConfig
import com.workpasshub.android.WorkPassApplication
import com.workpasshub.android.data.*
import com.workpasshub.android.data.attendance.*
import com.workpasshub.android.data.worklimit.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.json.*
import java.util.UUID

enum class Destination { HOME, TIME, PEOPLE, LEAVE, CLAIMS, INBOX, PAYROLL, PROFILE }
enum class LeaveTab { REQUESTS, BALANCES, CALENDAR }
data class WorkPassState(
    val serverUrl: String = "", val boot: Bootstrap? = null, val loading: Boolean = false,
    val busy: Boolean = false, val claimLocked: Boolean = false, val error: String? = null, val message: String? = null, val errorLanguage: String? = null,
    val destination: Destination = Destination.HOME, val month: String = singaporeMonth(),
    val timeStatus: String = "", val timePage: Page<Timesheet> = Page(), val timeRequestId: String? = null,
    val peopleSearch: String = "", val peoplePage: Page<Person> = Page(),
    val sitePage: Page<Site> = Page(),
    val timeDraft: TimeDraft? = null, val face: FaceState? = null,
    val faceSession: FaceSession? = null, val faceSiteId: String? = null, val photo: ByteArray? = null,
    val faceScreen: Boolean = false, val faceSubmitting: Boolean = false,
    val facePurpose: String? = null, val faceSites: FaceSitePickerState = FaceSitePickerState(),
    val leaveScope: String = "mine", val leaveStatus: String = "", val leavePage: LeavePage = LeavePage(),
    val leaveRequestId: String? = null, val leaveWithdrawalRecovery: Boolean = false, val leaveWithdrawalPending: Boolean = false,
    val leaveDraft: LeaveDraft? = null, val myPendingLeave: Int? = null, val reviewPendingLeave: Int? = null,
    val leaveTab: LeaveTab = LeaveTab.REQUESTS, val leaveConfiguration: LeaveConfiguration? = null, val leaveCapabilities: LeaveFormatCapabilities? = null,
    val leaveBalances: LeaveBalances? = null, val leaveYear: Int = singaporeToday().take(4).toInt(),
    val leaveCalendar: LeaveCalendar? = null, val leaveCalendarMonth: String = singaporeMonth(),
    val leaveCalendarDate: String = singaporeToday(), val leaveCalendarStatus: String = "",
    val leaveCalendarType: String = "", val leaveCalendarTeamId: String = "",
    val leavePreview: LeavePreview? = null, val leavePreviewFor: LeaveDraft? = null, val legacyEmploymentPreviewUnavailable: Boolean = false,
    val inboxPage: InboxPage = InboxPage(), val inboxFilter: String = "all", val unread: Int? = null,
    val conflicts: ConflictViewState? = null,
    val schedule: ScheduleViewState? = null, val scheduleConfiguration: ScheduleConfiguration? = null,
    val attendanceOpen: Boolean = false, val offlineAttendance: Boolean = false, val attendanceConfiguration: AttendanceConfiguration? = null,
)

class WorkPassViewModel(application: Application) : AndroidViewModel(application) {
    private val legacyLeavePreviewEpoch = LeavePreviewEpoch()
    private val store = (application as WorkPassApplication).sessionStore
    private val leaveWithdrawalJournal = LeaveWithdrawalJournal(store)
    private val _state = MutableStateFlow(WorkPassState(serverUrl = BuildConfig.DEFAULT_SERVER_URL))
    val state = _state.asStateFlow()
    val tenantLogin = TenantLoginController(viewModelScope, application)
    val reassignedLeaveController = ReassignedLeaveController(viewModelScope, { runCatching { leaveIdentity() }.getOrNull() },
        { company -> client().reassignedLeaveAvailable(company) },
        { company, user, cursor, requestId -> client().reassignedLeaveInbox(company, user, cursor, requestId) },
        { company, id, version, decision, reason -> client().reviewReassignedLeave(company, id, version, decision, reason); Unit },
        { forgetSession(); showError("session_expired") },
        { if (_state.value.destination == Destination.LEAVE) refresh() })
    private var api: WorkPassApi? = null
    private var contentJob: Job? = null
    private var startupJob: Job? = null
    private var authGeneration = 0L
    private var faceSubmissionJob: Job? = null
    private var facePreparationJob: Job? = null
    private var faceFlowGeneration = 0L
    private var faceLocationCapture = false
    private val attendanceRuntime = (application as WorkPassApplication).attendanceRuntime
    val workHistoryController = com.workpasshub.android.ui.profile.WorkHistoryController(viewModelScope, ::client, { _state.value.boot }) {
        forgetSession(); showError("session_expired")
    }
    val familyController = com.workpasshub.android.ui.profile.FamilyController(viewModelScope, ::client, { _state.value.boot }, store) {
        forgetSession(); showError("session_expired")
    }
    val ownOrganizationController = com.workpasshub.android.ui.profile.OwnOrganizationController(viewModelScope, ::client, { _state.value.boot }) {
        forgetSession(); showError("session_expired")
    }
    val contactController = com.workpasshub.android.ui.profile.ContactController(viewModelScope, ::client, { _state.value.boot }, store) {
        forgetSession(); showError("session_expired")
    }
    val payrollController = com.workpasshub.android.ui.payroll.PayrollSettlementController(viewModelScope, ::client, { _state.value.boot }, com.workpasshub.android.data.payroll.EncryptedPayrollJournal(application),
        unauthorized = { forgetSession(); showError("session_expired") })
    val adjustmentController = com.workpasshub.android.ui.payroll.AdjustmentController(viewModelScope, ::client, { _state.value.boot }, com.workpasshub.android.data.payroll.EncryptedAdjustmentJournal(application),
        unauthorized = { forgetSession(); showError("session_expired") },
        openOriginalPayroll = { id, scope, month -> payrollController.openExact(month, scope, id)?.join() })
    val holidayController = com.workpasshub.android.ui.holiday.HolidayController(viewModelScope, ::client, { _state.value.boot },
        unauthorized = { forgetSession(); showError("session_expired") },
        accessDenied = { clearLeaveSensitive(); scheduleController.clear(); rosterController.clear() })
    val entitlementController = com.workpasshub.android.ui.entitlement.EntitlementController(viewModelScope, ::client, { _state.value.boot }, com.workpasshub.android.data.entitlement.EncryptedEntitlementJournal(application),
        unauthorized = { forgetSession(); showError("session_expired") },
        accessDenied = { clearLeaveSensitive() },
        // A recovered earlier action must not erase a newer, unsubmitted draft.
        // Its preview is invalidated because the recovered action may change balances.
        committed = { _state.update { it.copy(leavePreview = null, leavePreviewFor = null, leavePage = LeavePage(), leaveBalances = null) } })
    val planningController = com.workpasshub.android.ui.planning.PlanningController(viewModelScope, ::client, { _state.value.boot },
        unauthorized = { forgetSession(); showError("session_expired") },
        accessDenied = { scheduleController.clear(); rosterController.clear() })
    val quantityController = com.workpasshub.android.ui.workquantity.WorkQuantityController(viewModelScope, ::client, { _state.value.boot },
        unauthorized = { forgetSession(); showError("session_expired") },
        accessDenied = { _state.update { it.copy(timePage = Page()) } })
    val workLimitController = com.workpasshub.android.ui.worklimit.WorkLimitController(viewModelScope, ::client, { _state.value.boot }, EncryptedLimitJournal(application),
        unauthorized = { forgetSession(); showError("session_expired") },
        accessDenied = { conflictController.clear(); batchController.clear(); attendanceController.clear(); _state.update { it.copy(timePage=Page(),timeDraft=null,attendanceOpen=false) } },
        committed = ::onWorkLimitCommitted)
    val rosterController = com.workpasshub.android.ui.roster.RosterController(viewModelScope, ::client, { _state.value.boot },
        unauthorized = { forgetSession(); showError("session_expired") },
        accessDenied = { scheduleController.clear(); attendanceController.clear(); _state.update { it.copy(attendanceOpen = false) } })
    val batchController = com.workpasshub.android.ui.timebatch.TimeBatchController(viewModelScope, ::client, { _state.value.boot }, com.workpasshub.android.data.timebatch.EncryptedBatchJournal(application)) { forgetSession(); showError("session_expired") }
    val attendanceController = AttendanceController(viewModelScope, attendanceRuntime, ::client, { _state.value.boot }) {
        forgetSession(); showError("session_expired")
    }
    val conflictController = ConflictController(::client, ::company, { block -> launch(busy = true, block = block) }) { value ->
        _state.update { it.copy(conflicts = value) }
    }
    val scheduleController = ScheduleController(::client, ::company, { block -> launch(busy = true, block = block) }) { value ->
        _state.update { it.copy(schedule = value) }
    }
    init {
        batchController.onWorkLimitOperation = { operation -> workLimitController.openOperation(operation) }
        attendanceController.onWorkLimitOperation = { operation, execute -> workLimitController.openOperation(operation, execute) }
        conflictController.onWorkLimitOperation = { operation -> workLimitController.openOperation(operation, execute = true) }
        viewModelScope.launch {
            attendanceRuntime.syncIssue.collect { issue ->
                if (issue in listOf("session_expired", "identity_changed")) { forgetSession(); showError(if (issue == "session_expired") issue!! else "session_expired") }
            }
        }
        if (_state.value.serverUrl.isNotBlank()) {
            val restored = runCatching { WorkPassApi(store, _state.value.serverUrl, BuildConfig.DEBUG) }.getOrNull()
            // Remembering the company server is not evidence of an active login.
            // A deliberate sign-out should reopen the form without an expired-session error.
            if (restored?.hasStoredCookies() == true) {
                api = restored
                attendanceRuntime.restore(restored.server.toString())
                startupJob = launch {
                    if (!attendanceRuntime.networkAvailable() && attendanceRuntime.activeContext.value != null) {
                        _state.update { it.copy(attendanceOpen = true, offlineAttendance = true) }; attendanceController.open(offline = true); return@launch
                    }
                    try { loadBootstrap() }
                    catch (e: java.io.IOException) {
                        if (e is ApiException || attendanceRuntime.activeContext.value == null) throw e
                        _state.update { it.copy(attendanceOpen = true, offlineAttendance = true) }
                        attendanceController.open(offline = true)
                    }
                }
            }
        }
    }

    private fun client() = api ?: throw ApiException("sign_in_required", 401)
    private fun company() = _state.value.boot?.company?.id ?: throw ApiException("company_required")
    internal fun claimTicket(): Long = authGeneration
    internal fun setClaimLock(ticket: Long, locked: Boolean) {
        if (ticket == authGeneration && _state.value.destination == Destination.CLAIMS) _state.update { it.copy(claimLocked = locked) }
    }
    private fun requireClaimTicket(ticket: Long, expectedCompany: String) {
        if (ticket != authGeneration || company() != expectedCompany || _state.value.destination != Destination.CLAIMS) throw CancellationException("identity_changed")
    }
    internal suspend fun claimRead(ticket: Long, companyId: String, view: String, params: Map<String, String?> = emptyMap()): JsonElement {
        requireClaimTicket(ticket, companyId); val result = client().claims(companyId, view, params); requireClaimTicket(ticket, companyId); return result
    }
    internal suspend fun claimWrite(ticket: Long, companyId: String, action: String, input: JsonObject): JsonObject {
        requireClaimTicket(ticket, companyId); val result = client().claimCommand(companyId, action, input); requireClaimTicket(ticket, companyId); return result
    }
    internal suspend fun claimUpload(ticket: Long, companyId: String, requestId: String, uploadId: String, filename: String, mime: String, bytes: ByteArray): JsonObject {
        requireClaimTicket(ticket, companyId); val result = client().uploadClaimReceipt(companyId, requestId, uploadId, filename, mime, bytes); requireClaimTicket(ticket, companyId); return result
    }
    internal suspend fun claimUnlinkedUploads(ticket: Long, companyId: String, requestId: String): List<JsonObject> {
        requireClaimTicket(ticket, companyId); val result = client().unlinkedClaimUploads(companyId, requestId); requireClaimTicket(ticket, companyId); return result
    }
    internal suspend fun claimDownload(ticket: Long, companyId: String, requestId: String, attachmentId: String): ByteArray {
        requireClaimTicket(ticket, companyId); val result = client().claimReceiptFile(companyId, requestId, attachmentId); requireClaimTicket(ticket, companyId); return result
    }
    internal fun leaveAttachmentTicket(): Long = authGeneration
    internal fun leaveHistoryIdentity() = leaveIdentity()
    internal suspend fun reassignmentOwnerHistory(ticket: Long, companyId: String, requestId: String): com.workpasshub.android.data.ReassignmentOwnerHistory? {
        requireLeaveAttachmentTicket(ticket, companyId)
        val currentIdentity = leaveIdentity() ?: throw CancellationException("identity_changed")
        val enabled = client().reassignedLeaveAvailable(companyId)
        requireLeaveAttachmentTicket(ticket, companyId)
        if (leaveIdentity() != currentIdentity) throw CancellationException("identity_changed")
        val result = if (enabled) client().reassignmentOwnerHistory(companyId, requestId) else null
        requireLeaveAttachmentTicket(ticket, companyId)
        if (leaveIdentity() != currentIdentity) throw CancellationException("identity_changed")
        return result
    }
    private fun requireLeaveAttachmentTicket(ticket: Long, expectedCompany: String) {
        if (ticket != authGeneration || company() != expectedCompany || _state.value.destination != Destination.LEAVE) throw CancellationException("identity_changed")
    }
    internal suspend fun leaveAttachments(ticket: Long, companyId: String, requestId: String): List<com.workpasshub.android.data.LeaveAttachment> {
        requireLeaveAttachmentTicket(ticket, companyId)
        val result = client().leaveAttachments(companyId, requestId)
        requireLeaveAttachmentTicket(ticket, companyId)
        return result
    }
    internal suspend fun uploadLeaveAttachment(ticket: Long, companyId: String, requestId: String, uploadId: String, filename: String, mime: String, bytes: ByteArray, medical: com.workpasshub.android.data.LeaveMedicalMetadata): com.workpasshub.android.data.LeaveAttachment {
        requireLeaveAttachmentTicket(ticket, companyId)
        val result = client().uploadLeaveAttachment(companyId, requestId, uploadId, filename, mime, bytes, medical)
        requireLeaveAttachmentTicket(ticket, companyId)
        return result
    }
    internal suspend fun readLeaveAttachment(ticket: Long, companyId: String, id: String): ByteArray {
        requireLeaveAttachmentTicket(ticket, companyId)
        val bytes = client().leaveAttachmentFile(companyId, id)
        requireLeaveAttachmentTicket(ticket, companyId)
        return bytes
    }
    private fun invalidateSessionReads() { reassignedLeaveController.clear(); authGeneration++; faceFlowGeneration++; facePreparationJob?.cancel(); ownOrganizationController.clear(); workHistoryController.clear(); familyController.clear(); contactController.clear(); payrollController.clear(); adjustmentController.clear(); holidayController.clear(); entitlementController.clear(); planningController.clear(); quantityController.clear(); workLimitController.clear(); rosterController.clear(); batchController.clear(); contentJob?.cancel(); startupJob?.cancel(); faceSubmissionJob?.cancel(); api?.cancelRequests(); clearLeaveSensitive(); _state.update { it.copy(inboxPage = InboxPage(), unread = null) } }
    private fun leaveIdentity() = _state.value.boot?.let { com.workpasshub.android.data.entitlement.EntitlementIdentity.from(client().server.toString(), it) }
    internal suspend fun checkOwnLeaveApproval(companyId: String, userId: String, requestId: String, version: Int): String {
        val before = leaveIdentity() ?: throw ApiException("sign_in_required", 401)
        if (_state.value.boot?.company?.id != companyId || _state.value.boot?.user?.id != userId) throw ApiException("invalid_request")
        val result = client().leaveApprovalAvailability(companyId, requestId, version)
        if (before != leaveIdentity() || _state.value.boot?.company?.id != companyId || _state.value.boot?.user?.id != userId) throw ApiException("invalid_request")
        return result
    }
    private fun clearLeaveSensitive() {
        legacyLeavePreviewEpoch.advance()
        _state.update { it.copy(leavePage = LeavePage(), leaveRequestId = null, leaveWithdrawalRecovery = false, leaveWithdrawalPending = false, leaveBalances = null, leaveCalendar = null, leaveCalendarType = "", leaveCalendarTeamId = "", leaveConfiguration = null, leaveCapabilities = null, leavePreview = null, leavePreviewFor = null, legacyEmploymentPreviewUnavailable = false, myPendingLeave = null, reviewPendingLeave = null) }
    }
    private suspend fun <T> guardedLeaveRead(block: suspend () -> T): T {
        val generation = authGeneration; val identity = leaveIdentity()
        try {
            val result = block()
            if (authGeneration != generation || leaveIdentity() != identity) throw CancellationException("identity_changed")
            return result
        } catch (e: CancellationException) { throw e } catch (e: Exception) {
            if (authGeneration != generation || leaveIdentity() != identity) throw CancellationException("identity_changed")
            clearLeaveSensitive(); throw e
        }
    }
    fun openEntitlements() { contentJob?.cancel(); entitlementController.open() }
    fun openHolidays() { contentJob?.cancel(); holidayController.open() }
    fun dismissError() = _state.update { it.copy(error = null, errorLanguage = null) }
    fun dismissMessage() = _state.update { it.copy(message = null) }
    fun showError(message: String) = _state.update { it.copy(error = message, errorLanguage = null) }

    fun signIn(server: String, email: String, password: String) = launch(busy = true) {
        invalidateSessionReads()
        attendanceController.clear(); attendanceRuntime.pause()
        val address = ServerAddress.parse(server, BuildConfig.DEBUG).toString()
        api?.clearSession() // Retire every old CookieJar before a new login can receive a session cookie.
        val next = WorkPassApi(store, address, BuildConfig.DEBUG)
        next.signIn(email, password)
        api = next
        store.put("server", address)
        _state.update { it.copy(serverUrl = address) }
        loadBootstrap()
    }
    fun signInEmployee(companyId: String, employeeNumber: String, password: String) = launch(busy = true) {
        invalidateSessionReads()
        attendanceController.clear(); attendanceRuntime.pause()
        if (BuildConfig.DEFAULT_SERVER_URL.isBlank()) throw ApiException("platform_unavailable")
        val address = ServerAddress.parse(BuildConfig.DEFAULT_SERVER_URL, BuildConfig.DEBUG).toString()
        api?.clearSession()
        val next = WorkPassApi(store, address, BuildConfig.DEBUG)
        val result = try { next.signInEmployee(companyId, employeeNumber, password) }
        catch (e: ApiException) {
            next.clearSession()
            throw if (e.status == 401 || e.status == 403) ApiException("employee_login_error", e.status) else e
        }
        api = next
        store.put("server", address); store.put("company", result.companyId)
        _state.update { it.copy(serverUrl = address) }
        if (result.requiresPasswordChange) tenantLogin.requirePasswordChange()
        else { tenantLogin.clearPasswordChange(); loadBootstrap(result.companyId, restore = false) }
    }
    fun changeEmployeePassword(currentPassword: String, newPassword: String) = launch(busy = true) {
        val result = try { client().changeEmployeePassword(currentPassword, newPassword, companyId = store.get("company")) }
        catch (e: ApiException) { throw if (e.status == 401) ApiException("initial_password_error", 401) else e }
        catch (e: java.io.IOException) { throw ApiException("password_change_uncertain") }
        tenantLogin.clearPasswordChange()
        loadBootstrap(result.companyId, restore = false)
    }
    fun changeOwnPassword(currentPassword: String, newPassword: String, onSuccess: () -> Unit) = launch(busy = true) {
        val generation = authGeneration
        val company = store.get("company") ?: throw ApiException("company_required")
        try { client().changeEmployeePassword(currentPassword, newPassword, companyId = company) }
        catch (e: ApiException) {
            // The endpoint intentionally returns the same 401 for an incorrect password,
            // lost eligibility and an expired session. Do not silently sign the user out.
            throw if (e.status == 401) ApiException("current_password_unverified", 400) else e
        }
        catch (e: java.io.IOException) { throw ApiException("password_change_uncertain") }
        if (generation != authGeneration || store.get("company") != company) throw CancellationException("identity_changed")
        onSuccess()
        _state.update { it.copy(message = "password_changed") }
    }
    fun reconnect() = launch {
        api = WorkPassApi(store, _state.value.serverUrl, BuildConfig.DEBUG)
        try { loadBootstrap() }
        catch (e: java.io.IOException) {
            if (e is ApiException || attendanceRuntime.activeContext.value == null) throw e
            _state.update { it.copy(attendanceOpen = true, offlineAttendance = true, error = "request_failed") }
            attendanceController.open(offline = true)
        }
    }
    private suspend fun loadBootstrap(companyId: String? = store.get("company"), restore: Boolean = true) {
        val generation = authGeneration
        contactController.clear()
        payrollController.clear(); adjustmentController.clear()
        holidayController.clear()
        entitlementController.clear()
        planningController.clear(); quantityController.clear(); workLimitController.clear()
        rosterController.clear()
        batchController.clear()
        conflictController.clear()
        scheduleController.clear()
        attendanceController.clear()
        _state.update { it.copy(scheduleConfiguration = null) }
        val boot = try { client().bootstrap(companyId) } catch (e: ApiException) {
            // A removed membership must not prevent access to the user's remaining companies.
            if (restore && companyId != null && e.status == 403) client().bootstrap() else throw e
        }
        if (authGeneration != generation) return
        _state.update { it.copy(boot = boot, face = null, timePage = Page(), peoplePage = Page(), sitePage = Page(), leavePage = LeavePage(), leaveRequestId = null, leaveWithdrawalRecovery = false, leaveWithdrawalPending = false, leaveStatus = "", leaveScope = if (boot.membership?.personId != null) "mine" else "review", myPendingLeave = null, reviewPendingLeave = null, inboxPage = InboxPage(), unread = null, leaveTab = LeaveTab.REQUESTS, leaveConfiguration = null, leaveBalances = null, leaveCalendar = null, leaveCalendarType = "", leaveCalendarTeamId = "", leavePreview = null, leavePreviewFor = null) }
        store.put("company", boot.company?.id)
        boot.company?.let { tenantLogin.rememberAuthenticatedCompany(LoginCompany(it.id, it.name)) }
        attendanceRuntime.bind(boot, client())
        _state.update { it.copy(attendanceOpen = false, offlineAttendance = false, attendanceConfiguration = null) }
        if (boot.company != null) loadDestination()
        val identity = leaveIdentity()
        if (identity?.personId != null && "self.read" in boot.permissions && "self.clock" in boot.permissions) {
            val pending = leaveWithdrawalJournal.read(identity)
            if (authGeneration != generation || leaveIdentity() != identity) return
            if (pending != null) _state.update { it.copy(destination = Destination.LEAVE, leaveTab = LeaveTab.REQUESTS, leaveScope = "mine", leaveStatus = "", leaveRequestId = pending.requestId, leaveWithdrawalRecovery = true, leaveWithdrawalPending = true, error = "leave_withdrawal_pending") }
        }
    }
    fun switchCompany(id: String) {
        if (_state.value.busy || _state.value.claimLocked) return
        invalidateSessionReads()
        conflictController.clear()
        scheduleController.clear()
        attendanceController.clear(); attendanceRuntime.pause()
        contentJob?.cancel()
        _state.update { it.copy(timeDraft = null, leaveDraft = null, leaveRequestId = null, leaveWithdrawalRecovery = false, leaveWithdrawalPending = false, leavePage = LeavePage(), leaveConfiguration = null, inboxPage = InboxPage(), faceScreen = false, photo = null, faceSession = null, facePurpose = null, faceSiteId = null, faceSites = FaceSitePickerState(), destination = Destination.HOME) }
        launch(busy = true) { loadBootstrap(id, restore = false) }
    }
    fun signOut(chooseOtherCompany: Boolean = false) = launch(busy = true) {
        invalidateSessionReads()
        attendanceController.clear(); attendanceRuntime.pause()
        // A server error leaves the current session visible so the user can retry revocation.
        client().signOut()
        conflictController.clear()
        scheduleController.clear()
        contentJob?.cancel()
        store.put("company", null)
        tenantLogin.clearPasswordChange()
        if (chooseOtherCompany) tenantLogin.select(null)
        _state.value = WorkPassState(serverUrl = _state.value.serverUrl)
    }
    fun forgetSession() {
        invalidateSessionReads()
        attendanceController.clear(); attendanceRuntime.pause()
        conflictController.clear()
        scheduleController.clear()
        api?.clearSession(); store.put("company", null)
        _state.value = WorkPassState(serverUrl = _state.value.serverUrl)
    }
    private fun transition(destination: Destination) {
        payrollController.clear(); adjustmentController.clear()
        holidayController.clear()
        entitlementController.clear()
        planningController.clear(); quantityController.clear(); workLimitController.clear()
        rosterController.clear()
        batchController.clear()
        conflictController.clear()
        scheduleController.clear()
        _state.update { it.copy(destination = destination, error = null, timeDraft = null, timeRequestId = null, leaveDraft = null) }
    }
    fun navigate(destination: Destination) {
        if (_state.value.busy || _state.value.claimLocked) return
        transition(destination)
        if (destination == Destination.TIME) _state.update { it.copy(timeRequestId = null, timePage = Page()) }
        if (destination == Destination.LEAVE) {
            val identity = leaveIdentity()
            if (identity?.personId != null && "self.read" in identity.permissions && "self.clock" in identity.permissions) {
                val pending = try { leaveWithdrawalJournal.read(identity) }
                catch (e: Exception) { showError("leave_withdrawal_storage_unavailable"); return }
                if (pending != null) _state.update {
                    val restoreTarget = it.leaveScope == "mine" && it.leaveRequestId == null
                    it.copy(leaveWithdrawalPending = true, leaveRequestId = if (restoreTarget) pending.requestId else it.leaveRequestId, leaveWithdrawalRecovery = restoreTarget || it.leaveWithdrawalRecovery)
                }
            }
        }
        refresh()
    }
    fun openInboxTimesheet(noticeId: String) {
        val state = _state.value
        if (state.busy || state.loading || state.claimLocked || state.destination != Destination.INBOX || state.boot?.capabilities?.canReadTime != true) return
        val notice = state.inboxPage.items.singleOrNull { it.id == noticeId } ?: return
        if (notice.kind != "time" || notice.sourceType != "timesheet" || notice.sourceId.isBlank() || notice.sourceId.length > 100) return
        contentJob?.cancel()
        transition(Destination.TIME)
        _state.update { it.copy(timeRequestId = notice.sourceId, timePage = Page()) }
        refresh()
    }
    fun openInboxContact(noticeId: String) {
        val state = _state.value
        if (state.busy || state.loading || state.claimLocked || state.destination != Destination.INBOX) return
        val notice = state.inboxPage.items.singleOrNull { it.id == noticeId } ?: return
        if (notice.kind != "profile" || notice.sourceType != "profile_result" || notice.sourceId.isBlank() || notice.sourceId.length > 100 || state.boot?.membership?.personId == null) return
        contactController.open(notice.sourceId)
    }
    fun closeInboxTimesheet() {
        if (_state.value.busy || _state.value.loading) return
        _state.update { it.copy(timeRequestId = null, timePage = Page()) }
        refresh()
    }
    fun openInboxPayroll(noticeId: String) {
        val state = _state.value
        if (state.busy || state.loading || state.claimLocked || state.destination != Destination.INBOX || "finance.read" !in state.boot?.permissions.orEmpty()) return
        val notice = state.inboxPage.items.singleOrNull { it.id == noticeId } ?: return
        if (notice.kind != "payroll" || notice.sourceType != "payroll_window" || notice.sourceId.isBlank() || notice.sourceId.length > 100) return
        val period = (notice.data["period"] as? kotlinx.serialization.json.JsonPrimitive)?.contentOrNull ?: return
        if (runCatching { java.time.YearMonth.parse(period).toString() == period }.getOrDefault(false).not()) return
        contentJob?.cancel()
        transition(Destination.PAYROLL)
        payrollController.openExact(period, "management", notice.sourceId)
    }
    fun refresh() {
        contentJob?.cancel()
        contentJob = launch { loadDestination() }
    }
    fun closeConflicts() { conflictController.clear(); refresh() }
    fun closeSchedule() { scheduleController.clear(); refresh() }
    fun openAttendance() { _state.update { it.copy(attendanceOpen = true) }; attendanceController.open(_state.value.offlineAttendance) }
    fun closeAttendance() { if (!_state.value.offlineAttendance) { attendanceController.clear(); _state.update { it.copy(attendanceOpen = false) }; refresh() } }
    fun setMonth(month: String) { _state.update { it.copy(month = month) }; refresh() }
    fun setTimeStatus(status: String) { _state.update { it.copy(timeStatus = status) }; refresh() }
    fun searchPeople(search: String) { _state.update { it.copy(peopleSearch = search) }; refresh() }

    private suspend fun loadDestination(append: Boolean = false) {
        val snapshot = _state.value
        if (snapshot.destination == Destination.PROFILE || snapshot.boot?.company == null) return
        val id = company()
        val leaveGeneration = authGeneration
        val leaveIdentity = leaveIdentity()
        when (snapshot.destination) {
            Destination.HOME -> {
                _state.update { it.copy(scheduleConfiguration = null) }
                val boot = client().bootstrap(id)
                if (_state.value.boot?.company?.id != id) return
                _state.update { it.copy(boot = boot) }
                attendanceRuntime.bind(boot, client())
                val attendanceConfig = client().attendanceConfiguration(id)
                if (_state.value.boot?.company?.id == id) { _state.update { it.copy(attendanceConfiguration = attendanceConfig) }; attendanceRuntime.update(attendanceConfig) }
                if (attendanceConfig.personId != null) {
                    val attendanceSites = client().attendanceSites(id, java.time.LocalDate.now(java.time.ZoneId.of(attendanceConfig.timezone)).toString(), attendanceConfig.personId)
                    if (_state.value.boot?.company?.id == id) attendanceRuntime.update(attendanceConfig, attendanceSites.items)
                }
                val scheduleConfig = client().scheduleConfiguration(id)
                if (_state.value.boot?.company?.id == id) _state.update { it.copy(scheduleConfiguration = scheduleConfig) }
                val homeIdentity = leaveIdentity()
                val homeCapability = homeIdentity?.let { client().leaveFormatCapabilities(id, it.userId) }
                if (authGeneration != leaveGeneration || leaveIdentity() != homeIdentity) return
                val homeRoster = homeIdentity != null && homeCapability?.matches(id, homeIdentity.userId) == true
                val leaveConfig = client().leaveConfiguration(id, rosterV2 = homeRoster)
                if (authGeneration != leaveGeneration || leaveIdentity() != homeIdentity) return
                _state.update { it.copy(leaveConfiguration = leaveConfig, leaveCapabilities = homeCapability, reviewPendingLeave = if (leaveConfig.canReview) it.reviewPendingLeave else 0) }
                if (boot.membership?.personId != null) {
                    if ("self.clock" in boot.permissions) {
                        val face = client().faceState(id)
                        if (_state.value.boot?.company?.id == id) _state.update { it.copy(face = face) }
                    } else _state.update { it.copy(face = null) }
                    val mine = client().leaves(id, "mine", "pending", pageSize = 1, rosterV2 = homeRoster)
                    if (authGeneration == leaveGeneration && leaveIdentity() == homeIdentity) _state.update { it.copy(myPendingLeave = mine.total) }
                }
                if (leaveConfig.canReview) {
                    val review = client().leaves(id, "review", "pending", pageSize = 1, rosterV2 = homeRoster)
                    if (authGeneration == leaveGeneration && leaveIdentity() == homeIdentity) _state.update { it.copy(reviewPendingLeave = review.total) }
                }
                val inbox = client().inbox(id, rosterV2 = homeRoster)
                if (authGeneration == leaveGeneration && leaveIdentity() == homeIdentity) _state.update { it.copy(unread = inbox.unread) }
            }
            Destination.TIME -> {
                val generation = authGeneration
                val exact = snapshot.timeRequestId
                // A revoked or failed exact-ID read must not leave an earlier record visible.
                if (exact != null) _state.update { it.copy(timePage = Page()) }
                val result = if (exact == null) client().timesheets(id, snapshot.month, snapshot.timeStatus, if (append) snapshot.timePage.page + 1 else 1)
                    else client().conflictTimesheet(id, exact).let { row -> Page(items = listOfNotNull(row), total = if (row == null) 0 else 1, pageSize = 1) }
                if (authGeneration == generation && _state.value.boot?.company?.id == id && _state.value.destination == Destination.TIME && _state.value.timeRequestId == exact)
                    _state.update { it.copy(timePage = result.copy(items = if (append && exact == null) snapshot.timePage.items + result.items else result.items)) }
            }
            Destination.PEOPLE -> {
                val result = client().people(id, singaporeToday(), snapshot.peopleSearch, if (append) snapshot.peoplePage.page + 1 else 1)
                if (_state.value.boot?.company?.id == id) _state.update { it.copy(peoplePage = result.copy(items = if (append) snapshot.peoplePage.items + result.items else result.items)) }
            }
            Destination.PAYROLL -> {
                // Await the owned request so existing workspace loading and cancellation UI remain accurate.
                val adjustment = adjustmentController.state.value
                if (adjustment?.view == com.workpasshub.android.ui.payroll.AdjustmentView.ORIGINAL) payrollController.refresh()?.join()
                else if (adjustment != null) adjustmentController.refresh()?.join()
                else if (append) payrollController.list((payrollController.state.value?.listPage ?: 1) + 1)?.join() else payrollController.open(snapshot.month)?.join()
            }
            Destination.LEAVE -> {
                try {
                if (!append) _state.update { it.copy(leavePage = LeavePage(), leaveBalances = null, leaveCalendar = null, leaveCapabilities = null) }
                val identity = leaveIdentity ?: throw IllegalArgumentException("invalid_response")
                val capabilities = client().leaveFormatCapabilities(id, identity.userId)
                if (authGeneration != leaveGeneration || leaveIdentity() != identity) return
                val roster = capabilities.matches(id, identity.userId)
                _state.update { it.copy(leaveCapabilities = capabilities) }
                if (!append) {
                    val config = client().leaveConfiguration(id, rosterV2 = roster)
                    if (authGeneration != leaveGeneration || leaveIdentity() != leaveIdentity) {
                        return
                    }
                    _state.update { it.copy(leaveConfiguration = config) }
                }
                when (snapshot.leaveTab) {
                    LeaveTab.REQUESTS -> {
                        val result = client().leaves(id, snapshot.leaveScope, snapshot.leaveStatus, if (append) snapshot.leavePage.page + 1 else 1, requestId = snapshot.leaveRequestId, rosterV2 = roster)
                        if (snapshot.leaveRequestId != null && (result.items.size > 1 || result.items.any { it.id != snapshot.leaveRequestId })) throw IllegalArgumentException("invalid_response")
                        result.items.forEach { it.funding?.validate(it.durationMinutes, saved = true) }
                        if (authGeneration == leaveGeneration && leaveIdentity() == leaveIdentity && _state.value.leaveTab == snapshot.leaveTab && _state.value.leaveScope == snapshot.leaveScope && _state.value.leaveStatus == snapshot.leaveStatus && _state.value.leaveRequestId == snapshot.leaveRequestId) {
                            if (snapshot.leaveWithdrawalRecovery && result.items.isEmpty()) throw ApiException("leave_withdrawal_uncertain")
                            _state.update { it.copy(leavePage = result.copy(items = if (append) snapshot.leavePage.items + result.items else result.items), leaveWithdrawalRecovery = false) }
                        }
                    }
                    LeaveTab.BALANCES -> {
                        val result = client().leaveBalances(id, snapshot.leaveYear, rosterV2 = roster)
                        result.validateFormat(roster, identity.personId, snapshot.leaveYear)
                        if (authGeneration == leaveGeneration && leaveIdentity() == leaveIdentity && _state.value.leaveYear == snapshot.leaveYear) _state.update { it.copy(leaveBalances = result) }
                    }
                    LeaveTab.CALENDAR -> {
                        val result = client().leaveCalendar(id, snapshot.leaveCalendarMonth, snapshot.leaveCalendarType, snapshot.leaveCalendarTeamId, rosterV2 = roster)
                        if (snapshot.leaveCalendarTeamId.isNotBlank() && (result.teams?.none { it.id == snapshot.leaveCalendarTeamId } != false || result.items.any { it.teamVisibleDates == null })) throw IllegalArgumentException("invalid_response")
                        if (authGeneration == leaveGeneration && leaveIdentity() == leaveIdentity && _state.value.leaveTab == snapshot.leaveTab && _state.value.leaveCalendarMonth == snapshot.leaveCalendarMonth && _state.value.leaveCalendarType == snapshot.leaveCalendarType && _state.value.leaveCalendarTeamId == snapshot.leaveCalendarTeamId) _state.update { it.copy(leaveCalendar = result) }
                    }
                }
                } catch (e: CancellationException) { throw e } catch (e: Exception) {
                    if (authGeneration != leaveGeneration || leaveIdentity() != leaveIdentity) return
                    if (snapshot.leaveTab == LeaveTab.CALENDAR && (_state.value.leaveTab != snapshot.leaveTab || _state.value.leaveCalendarMonth != snapshot.leaveCalendarMonth || _state.value.leaveCalendarType != snapshot.leaveCalendarType || _state.value.leaveCalendarTeamId != snapshot.leaveCalendarTeamId)) return
                    val keepRecovery = snapshot.leaveWithdrawalRecovery && snapshot.leaveTab == LeaveTab.REQUESTS && snapshot.leaveScope == "mine" && snapshot.leaveRequestId != null && _state.value.leaveTab == snapshot.leaveTab && _state.value.leaveScope == snapshot.leaveScope && _state.value.leaveRequestId == snapshot.leaveRequestId && leaveWithdrawalOutcomeUncertain(e)
                    // The journal is independent of the active filter or tab. A failed list read
                    // must not hide the way back to it; authorization failures still clear the UI.
                    val keepPending = snapshot.leaveWithdrawalPending && _state.value.leaveWithdrawalPending && !(e is ApiException && e.status in listOf(401, 403))
                    clearLeaveSensitive()
                    if (keepRecovery) {
                        _state.update { it.copy(leaveScope = "mine", leaveStatus = "", leaveRequestId = snapshot.leaveRequestId, leaveWithdrawalRecovery = true, leaveWithdrawalPending = snapshot.leaveWithdrawalPending, leaveTab = LeaveTab.REQUESTS) }
                        throw ApiException(if (snapshot.leaveWithdrawalPending) "leave_withdrawal_pending" else "leave_withdrawal_uncertain")
                    }
                    if (keepPending) _state.update { it.copy(leaveWithdrawalPending = true) }
                    throw e
                }
            }
            Destination.INBOX -> {
                val identity = leaveIdentity ?: throw IllegalArgumentException("invalid_response")
                if (!append) _state.update { it.copy(inboxPage = InboxPage(), unread = null) }
                try {
                    val capability = client().leaveFormatCapabilities(id, identity.userId)
                    if (authGeneration != leaveGeneration || leaveIdentity() != identity) return
                    val keepPrevious = append && snapshot.leaveCapabilities == capability
                    val result = client().inbox(id, snapshot.inboxFilter, if (keepPrevious) snapshot.inboxPage.page + 1 else 1, rosterV2 = capability.matches(id, identity.userId))
                    if (authGeneration == leaveGeneration && leaveIdentity() == identity && _state.value.destination == Destination.INBOX && _state.value.inboxFilter == snapshot.inboxFilter) _state.update { it.copy(inboxPage = result.copy(items = if (keepPrevious) snapshot.inboxPage.items + result.items else result.items), unread = result.unread, leaveCapabilities = capability) }
                } catch (e: CancellationException) { throw e } catch (e: Exception) {
                    if (authGeneration != leaveGeneration || leaveIdentity() != identity || _state.value.destination != Destination.INBOX || _state.value.inboxFilter != snapshot.inboxFilter) return
                    _state.update { it.copy(inboxPage = InboxPage(), unread = null, leaveCapabilities = null) }; throw e
                }
            }
            Destination.CLAIMS, Destination.PROFILE -> Unit
        }
    }
    fun loadMore() { if (!_state.value.loading) contentJob = launch { loadDestination(append = true) } }
    fun setInboxFilter(filter: String) { _state.update { it.copy(inboxFilter = filter) }; refresh() }
    fun markRead(id: String) = launch(busy = true) {
        val snapshot = _state.value
        if (snapshot.destination != Destination.INBOX || snapshot.inboxPage.items.none { it.id == id }) return@launch
        val generation = authGeneration; val identity = leaveIdentity() ?: return@launch
        try {
            val capability = client().leaveFormatCapabilities(identity.companyId, identity.userId)
            if (authGeneration != generation || leaveIdentity() != identity || _state.value.destination != Destination.INBOX || _state.value.inboxPage.items.none { it.id == id }) return@launch
            if (snapshot.leaveCapabilities != capability) { loadDestination(); return@launch }
            client().markRead(identity.companyId, id, rosterV2 = capability.matches(identity.companyId, identity.userId))
            if (authGeneration == generation && leaveIdentity() == identity && _state.value.destination == Destination.INBOX) loadDestination()
        } catch (e: CancellationException) { throw e } catch (e: Exception) {
            if (authGeneration != generation || leaveIdentity() != identity || _state.value.destination != Destination.INBOX) return@launch
            _state.update { it.copy(inboxPage = InboxPage(), unread = null, leaveCapabilities = null) }; throw e
        }
    }

    fun openLeaves(scope: String = _state.value.leaveScope, status: String = "", requestId: String? = null) {
        _state.update { it.copy(leaveScope = scope, leaveStatus = status, leaveRequestId = requestId, leaveWithdrawalRecovery = false, leavePage = LeavePage(), leaveTab = LeaveTab.REQUESTS) }
        navigate(Destination.LEAVE)
    }
    fun setLeaveStatus(status: String) { _state.update { it.copy(leaveStatus = status, leaveRequestId = null, leaveWithdrawalRecovery = false, leavePage = LeavePage()) }; refresh() }
    fun showAllLeaveRequests() { _state.update { it.copy(leaveRequestId = null, leaveWithdrawalRecovery = false, leavePage = LeavePage()) }; refresh() }
    fun selectLeaveTab(tab: LeaveTab) { _state.update { it.copy(leaveTab = tab) }; refresh() }
    fun setLeaveYear(year: Int) { if (year in 2000..2199) { _state.update { it.copy(leaveYear = year, leaveBalances = null) }; refresh() } }
    fun setLeaveCalendarMonth(month: String) { _state.update { it.copy(leaveCalendarMonth = month, leaveCalendarDate = "$month-01", leaveCalendar = null) }; refresh() }
    fun selectLeaveCalendarDate(date: String) = _state.update { it.copy(leaveCalendarDate = date) }
    fun setLeaveCalendarStatus(status: String) = _state.update { it.copy(leaveCalendarStatus = status) }
    fun setLeaveCalendarType(type: String) { if (type in listOf("", "annual", "sick", "unpaid", "other")) { _state.update { it.copy(leaveCalendarType = type, leaveCalendar = null) }; refresh() } }
    fun setLeaveCalendarTeam(teamId: String) {
        if (teamId.isNotEmpty() && _state.value.leaveCalendar?.teams?.none { it.id == teamId } != false) return
        _state.update { it.copy(leaveCalendarTeamId = teamId, leaveCalendar = null) }; refresh()
    }
    fun newLeave() {
        launch(busy = true) {
            val id = company()
            val generation = authGeneration; val identity = leaveIdentity()
            val currentIdentity = identity ?: throw IllegalArgumentException("invalid_response")
            val capability = guardedLeaveRead { client().leaveFormatCapabilities(id, currentIdentity.userId) }
            val config = guardedLeaveRead { client().leaveConfiguration(id, rosterV2 = capability.matches(id, currentIdentity.userId)) }
            if (authGeneration != generation || leaveIdentity() != identity) return@launch
            val policy = config.selectablePolicies(capability).firstOrNull()
            if (config.managed && policy == null) throw IllegalArgumentException(if (config.hasUnsupportedPolicies) "leave_format_unsupported" else "leave_policy_required")
            _state.update { it.copy(leaveConfiguration = config, leaveCapabilities = capability, leaveDraft = policy?.let { p -> draftForPolicy(LeaveDraft(), p) } ?: LeaveDraft(), leavePreview = null, leavePreviewFor = null) }
        }
    }
    private fun draftForPolicy(draft: LeaveDraft, policy: LeavePolicy): LeaveDraft {
        val unit = if ("day" in policy.definition.allowedUnits) "day" else policy.definition.allowedUnits.first()
        val start = java.time.LocalTime.parse(policy.definition.dayStartTime)
        val endMinute = start.hour * 60 + start.minute + minOf(60, policy.definition.dailyMinutes)
        return draft.copy(policyId = policy.id, leaveType = policy.definition.leaveType, unit = unit,
            startTime = policy.definition.dayStartTime, endTime = minuteClock(endMinute),
            endOn = if (unit == "day") draft.endOn else draft.startOn)
    }
    fun selectLeavePolicy(id: String) {
        val draft = _state.value.leaveDraft ?: return
        val policy = _state.value.leaveConfiguration?.selectablePolicies(_state.value.leaveCapabilities)?.find { it.id == id } ?: return
        updateLeave(draftForPolicy(draft, policy))
    }
    fun updateLeave(draft: LeaveDraft) {
        legacyLeavePreviewEpoch.advance()
        _state.update { it.copy(leaveDraft = draft, leavePreview = null, leavePreviewFor = null, legacyEmploymentPreviewUnavailable = false, error = null) }
    }
    fun closeLeave() { if (!_state.value.busy) { legacyLeavePreviewEpoch.advance(); _state.update { it.copy(leaveDraft = null, leavePreview = null, leavePreviewFor = null, legacyEmploymentPreviewUnavailable = false) } } }
    fun previewLegacyEmployment() {
        val draft = _state.value.leaveDraft ?: return
        if (_state.value.leaveConfiguration?.managed != false) return
        val generation = authGeneration; val identity = leaveIdentity()
        val ticket = legacyLeavePreviewEpoch.advance()
        _state.update { it.copy(leavePreview = null, leavePreviewFor = null, legacyEmploymentPreviewUnavailable = false) }
        viewModelScope.launch {
            try {
                val preview = client().previewLeave(company(), draft)
                preview.validateFor(draft)
                if (legacyLeavePreviewEpoch.isCurrent(ticket) && authGeneration == generation && leaveIdentity() == identity && _state.value.leaveDraft == draft)
                    _state.update { it.copy(leavePreview = preview, leavePreviewFor = draft, legacyEmploymentPreviewUnavailable = false) }
            } catch (e: CancellationException) { throw e
            } catch (_: Exception) {
                if (legacyLeavePreviewEpoch.isCurrent(ticket) && authGeneration == generation && leaveIdentity() == identity && _state.value.leaveDraft == draft)
                    _state.update { it.copy(legacyEmploymentPreviewUnavailable = true) }
            }
        }
    }
    fun previewLeave() {
        launch(busy = true) {
            val draft = _state.value.leaveDraft ?: return@launch
            _state.update { it.copy(leavePreview = null, leavePreviewFor = null) }
            validateLeavePolicy(draft)
            LeaveValidation.validate(draft, requireReason = false)?.let { throw IllegalArgumentException(it) }
            val id = company()
            val generation = authGeneration; val identity = leaveIdentity()
            val capability = _state.value.leaveCapabilities
            val policy = _state.value.leaveConfiguration?.selectablePolicies(capability)?.singleOrNull { it.id == draft.policyId }
            val roster = policy?.definition?.calculation?.mode == "roster"
            if (roster) require(identity != null && capability?.matches(id, identity.userId) == true && capability.rosterSubmit) { "leave_format_unsupported" }
            val preview = guardedLeaveRead { client().previewLeave(id, draft, rosterV2 = roster) }
            preview.validateFor(draft, capability, policy?.definition?.calculation?.mode)
            if (policy?.definition?.funding?.kind == "entitlement_lots") require(preview.funding != null) { "invalid_response" }
            if (authGeneration == generation && leaveIdentity() == identity && _state.value.leaveDraft == draft && _state.value.leaveCapabilities == capability) _state.update { it.copy(leavePreview = preview, leavePreviewFor = draft) }
        }
    }
    private fun validateLeavePolicy(draft: LeaveDraft) {
        val configuration = _state.value.leaveConfiguration ?: throw IllegalArgumentException("invalid_response")
        if (configuration.managed) {
            val capability = _state.value.leaveCapabilities
            val policy = configuration.selectablePolicies(capability).find { it.id == draft.policyId }
                ?: throw IllegalArgumentException("leave_policy_required")
            if (draft.unit !in policy.definition.allowedUnits) throw IllegalArgumentException("leave_invalid_unit")
            if (policy.definition.calculation?.mode == "roster") {
                val identity = leaveIdentity() ?: throw IllegalArgumentException("leave_format_unsupported")
                require(capability?.matches(identity.companyId, identity.userId) == true && capability.rosterSubmit) { "leave_format_unsupported" }
                require(draft.unit == "day" || (draft.unit == "half_day" && policy.definition.calculation.halfDay == "paid_minutes")) { "leave_invalid_unit" }
            }
        }
    }
    fun submitLeave(employmentWarningAcknowledged: Boolean = false) = launch(busy = true) {
        val draft = _state.value.leaveDraft ?: return@launch
        validateLeavePolicy(draft)
        LeaveValidation.validate(draft)?.let { throw IllegalArgumentException(it) }
        if (_state.value.leaveConfiguration?.managed == true && (_state.value.leavePreviewFor != draft || _state.value.leavePreview?.canSubmit != true)) throw IllegalArgumentException("leave_preview_stale")
        val preview = _state.value.leavePreview
        if (_state.value.leavePreviewFor != draft || preview == null || _state.value.legacyEmploymentPreviewUnavailable || (preview.employmentEndConflict && !employmentWarningAcknowledged)) throw IllegalArgumentException("leave_preview_stale")
        if (preview.managed) {
            val capability = _state.value.leaveCapabilities
            val policy = _state.value.leaveConfiguration?.selectablePolicies(capability)?.find { it.id == draft.policyId }
            entitlementController.submitLeave(draft, preview, capability, policy?.definition?.calculation?.mode)
            _state.update { it.copy(leaveDraft = null, leavePreview = null, leavePreviewFor = null, destination = Destination.LEAVE) }
            return@launch
        }
        val generation = authGeneration; val identity = leaveIdentity()
        try {
            client().leaveCommand(company(), "submit", draft.submission())
        } catch (e: CancellationException) { throw e
        } catch (e: Exception) {
            if (authGeneration != generation || leaveIdentity() != identity) return@launch
            clearLeaveSensitive()
            throw e
        }
        if (authGeneration != generation || leaveIdentity() != identity) return@launch
        _state.update { it.copy(leaveDraft = null, leavePreview = null, leavePreviewFor = null, destination = Destination.LEAVE, leaveTab = LeaveTab.REQUESTS, leaveScope = "mine", leaveStatus = "", leaveRequestId = null, leaveWithdrawalRecovery = false, message = "leave_submitted") }
        loadDestination()
    }
    fun actOnLeave(row: LeaveRequest, action: String, reason: String = "") = launch(busy = true) {
        if (action != "cancel" && reason.trim().isEmpty()) throw IllegalArgumentException("leave_review_reason_required")
        val generation = authGeneration; val identity = leaveIdentity()
        val roster = row.calculationMode == "roster"
        var commandStarted = false
        var durable: PendingLeaveWithdrawal? = null
        if (roster) {
            val capability = _state.value.leaveCapabilities
            require(identity != null && capability?.matches(identity.companyId, identity.userId) == true && (action == "cancel" || capability.rosterReview)) { "leave_format_unsupported" }
        }
        try {
            if (roster) {
                val currentIdentity = identity ?: throw IllegalArgumentException("leave_format_unsupported")
                val fresh = client().leaveFormatCapabilities(currentIdentity.companyId, currentIdentity.userId)
                if (authGeneration != generation || leaveIdentity() != identity) return@launch
                require(fresh.matches(currentIdentity.companyId, currentIdentity.userId) && (action == "cancel" || fresh.rosterReview)) { "leave_format_unsupported" }
            }
            if (action == "cancel") {
                val currentIdentity = identity ?: throw ApiException("sign_in_required", 401)
                val person = currentIdentity.personId ?: throw ApiException("permission_denied", 403)
                val previous = leaveWithdrawalJournal.read(currentIdentity)
                if (previous != null) {
                    _state.update { it.copy(leaveScope = "mine", leaveStatus = "", leaveRequestId = previous.requestId, leaveWithdrawalRecovery = true, leaveWithdrawalPending = true, leaveTab = LeaveTab.REQUESTS) }
                    throw ApiException("leave_withdrawal_pending")
                }
                val supported = client().leaveWithdrawalRecoveryAvailable(currentIdentity.companyId, currentIdentity.userId, person)
                if (authGeneration != generation || leaveIdentity() != identity) return@launch
                if (supported) {
                    durable = PendingLeaveWithdrawal(row.id, row.version, UUID.randomUUID().toString(), roster)
                    try { leaveWithdrawalJournal.write(currentIdentity, durable!!) }
                    catch (e: Exception) { throw IllegalStateException("leave_withdrawal_storage_unavailable", e) }
                    _state.update { it.copy(leaveWithdrawalPending = true) }
                }
            }
            commandStarted = true
            val response = client().leaveCommand(company(), if (action == "cancel") "cancel" else "review", buildJsonObject {
            put("id", row.id); put("version", row.version)
            durable?.let { put("idempotencyKey", it.key) }
            if (action != "cancel") { put("decision", action); put("reason", reason.trim()) }
        }, rosterV2 = roster)
            if (durable != null) {
                if (response.jsonObject["id"]?.jsonPrimitive?.contentOrNull != row.id) throw ApiException("invalid_response")
                if (authGeneration != generation || leaveIdentity() != identity) return@launch
                leaveWithdrawalJournal.clear(identity!!, durable!!)
                _state.update { it.copy(leaveWithdrawalPending = false) }
            }
        } catch (e: CancellationException) { throw e } catch (e: Exception) {
            if (authGeneration != generation || leaveIdentity() != identity) return@launch
            val existing = if (action == "cancel" && identity != null) leaveWithdrawalJournal.read(identity) else null
            clearLeaveSensitive()
            if (existing != null) {
                _state.update { it.copy(leaveScope = "mine", leaveStatus = "", leaveRequestId = existing.requestId, leaveWithdrawalRecovery = true, leaveWithdrawalPending = true, leaveTab = LeaveTab.REQUESTS) }
                if (e is ApiException && e.status in listOf(401, 403)) throw e
                throw ApiException("leave_withdrawal_pending")
            }
            if (action == "cancel" && commandStarted && leaveWithdrawalOutcomeUncertain(e)) {
                _state.update { it.copy(leaveScope = "mine", leaveStatus = "", leaveRequestId = row.id, leaveWithdrawalRecovery = true, leaveTab = LeaveTab.REQUESTS) }
                throw ApiException("leave_withdrawal_uncertain")
            }
            throw e
        }
        if (authGeneration != generation || leaveIdentity() != identity) return@launch
        _state.update { it.copy(message = "leave_updated") }
        loadDestination()
    }

    /** Explicitly resend only the durable original command; never mint a replacement key. */
    fun recoverLeaveWithdrawal() = launch(busy = true) {
        val generation = authGeneration
        val identity = leaveIdentity() ?: throw ApiException("sign_in_required", 401)
        val person = identity.personId ?: throw ApiException("permission_denied", 403)
        val pending = leaveWithdrawalJournal.read(identity) ?: throw ApiException("leave_withdrawal_storage_unavailable")
        if (!client().leaveWithdrawalRecoveryAvailable(identity.companyId, identity.userId, person)) throw ApiException("leave_withdrawal_update_required")
        if (authGeneration != generation || leaveIdentity() != identity) return@launch
        if (pending.roster) {
            val capability = client().leaveFormatCapabilities(identity.companyId, identity.userId)
            if (authGeneration != generation || leaveIdentity() != identity) return@launch
            require(capability.matches(identity.companyId, identity.userId)) { "leave_format_unsupported" }
        }
        try {
            val response = client().leaveCommand(identity.companyId, "cancel", buildJsonObject {
                put("id", pending.requestId); put("version", pending.version); put("idempotencyKey", pending.key)
            }, rosterV2 = pending.roster)
            if (response.jsonObject["id"]?.jsonPrimitive?.contentOrNull != pending.requestId) throw ApiException("invalid_response")
        } catch (e: CancellationException) { throw e } catch (e: Exception) {
            if (authGeneration != generation || leaveIdentity() != identity) return@launch
            if (e is ApiException && e.status == 409) {
                val rows = client().leaves(identity.companyId, "mine", requestId = pending.requestId, rosterV2 = pending.roster).items
                val row = rows.singleOrNull()
                if (row == null || row.id != pending.requestId || row.personId != person || row.status !in listOf("approved", "rejected", "cancelled") || row.version <= pending.version) throw ApiException("leave_withdrawal_pending")
            } else {
                if (e is ApiException && e.status in listOf(401, 403)) throw e
                throw ApiException("leave_withdrawal_pending")
            }
        }
        if (authGeneration != generation || leaveIdentity() != identity) return@launch
        try { leaveWithdrawalJournal.clear(identity, pending) }
        catch (e: Exception) { throw IllegalStateException("leave_withdrawal_storage_unavailable", e) }
        _state.update { it.copy(destination = Destination.LEAVE, leaveScope = "mine", leaveStatus = "", leaveRequestId = pending.requestId, leaveTab = LeaveTab.REQUESTS, leaveWithdrawalRecovery = false, leaveWithdrawalPending = false) }
        loadDestination()
    }

    fun editTime(row: Timesheet? = null, personId: String = "") = launch {
        val id = company()
        val date = row?.date ?: singaporeToday()
        val people = client().people(id, date)
        val sites = client().sites(id, date)
        if (_state.value.boot?.company?.id != id) return@launch
        _state.update { it.copy(peoplePage = people, sitePage = sites, timeDraft = row?.let { r ->
            TimeDraft(r.id, r.version, r.personId, r.siteId, r.date, r.startTime ?: "", r.endTime ?: "", r.breakMinutes.toString(), r.normalMinutes.toString(), r.otMinutes.toString(), r.remark)
        } ?: TimeDraft(personId = personId)) }
    }
    fun updateDraft(draft: TimeDraft) = _state.update { it.copy(timeDraft = draft, error = null) }
    fun changeDraftDate(date: String) {
        val draft = _state.value.timeDraft ?: return
        if (draft.id != null) return
        _state.update { it.copy(timeDraft = draft.copy(date = date, personId = "", siteId = "")) }
        launch {
            val id = company()
            val people = client().people(id, date)
            val sites = client().sites(id, date)
            if (_state.value.boot?.company?.id == id && _state.value.timeDraft?.date == date) _state.update { it.copy(peoplePage = people, sitePage = sites) }
        }
    }
    fun searchDraftPeople(search: String) = launch {
        val date = _state.value.timeDraft?.date ?: return@launch
        val id = company()
        val page = client().people(id, date, search)
        if (_state.value.boot?.company?.id == id && _state.value.timeDraft?.date == date) _state.update { it.copy(peoplePage = page) }
    }
    fun loadMoreDraftPeople(search: String) = launch {
        val snapshot = _state.value
        val date = snapshot.timeDraft?.date ?: return@launch
        if (snapshot.peoplePage.items.size >= snapshot.peoplePage.total) return@launch
        val id = company()
        val page = client().people(id, date, search, snapshot.peoplePage.page + 1)
        if (_state.value.boot?.company?.id == id && _state.value.timeDraft?.date == date) _state.update { it.copy(peoplePage = page.copy(items = snapshot.peoplePage.items + page.items)) }
    }
    fun loadMoreSites() = launch {
        val id = company()
        val snapshot = _state.value
        if (snapshot.sitePage.items.size >= snapshot.sitePage.total) return@launch
        val page = client().sites(id, snapshot.timeDraft?.date ?: singaporeToday(), snapshot.sitePage.page + 1)
        if (_state.value.boot?.company?.id == id && _state.value.timeDraft?.date == snapshot.timeDraft?.date)
            _state.update { it.copy(sitePage = page.copy(items = snapshot.sitePage.items + page.items)) }
    }
    fun closeDraft() { if (!_state.value.busy) _state.update { it.copy(timeDraft = null, error = null) } }
    private fun currentTimeOperation(): LimitOperation {
        val draft = requireNotNull(_state.value.timeDraft)
        TimeValidation.validate(draft)?.let { throw IllegalArgumentException(it) }
        return LimitOperation.from("time.save", buildJsonObject {
            draft.id?.let { put("id", it) }; draft.version?.let { put("version", it) }
            put("personId", draft.personId); put("siteId", draft.siteId); put("date", draft.date)
            put("startTime", draft.startTime); put("endTime", draft.endTime)
            put("breakMinutes", draft.breakMinutes.toInt()); put("normalMinutes", draft.normalMinutes.toInt()); put("otMinutes", draft.otMinutes.toInt()); put("remark", draft.remark)
        })
    }
    fun checkTimeLimits() = launch { workLimitController.openOperation(currentTimeOperation()) }
    fun saveTime() = launch(busy = true) { workLimitController.openOperation(currentTimeOperation(), execute = true) }
    fun timeAction(row: Timesheet, action: String, reason: String = "") = launch(busy = true) {
        val data = buildJsonObject { put("id",row.id);put("version",row.version);put("reason",reason) }
        if(action in listOf("submit","approve")) workLimitController.openOperation(LimitOperation.from("time.$action",data),execute=true)
        else {
            client().command(company(), "time.$action", JsonObject(data+("idempotencyKey" to JsonPrimitive("android-$action-${row.id}-${row.version}"))))
            _state.update { it.copy(message = "action_saved") }; loadDestination()
        }
    }
    private fun onWorkLimitCommitted(operation: LimitOperation, result: JsonObject) {
        if(operation.action=="time.save") _state.update { it.copy(timeDraft=null,timeRequestId=null,destination=Destination.TIME,month=operation.data["date"]?.jsonPrimitive?.content?.take(7) ?: it.month,timeStatus="") }
        if(operation.action.startsWith("time.")) { conflictController.clear(); _state.update { it.copy(timePage=Page(),message="action_saved") }; refresh() }
        if(operation.action.startsWith("batch.")) operation.data["id"]?.jsonPrimitive?.contentOrNull?.let { batchController.detail(it) }
        if(operation.action=="attendance.drafts.create") { val month=attendanceController.state.value?.day?.businessDate?.take(7) ?: _state.value.month; attendanceController.clear(); _state.update { it.copy(attendanceOpen=false,destination=Destination.TIME,month=month,timeRequestId=null,timePage=Page(),message="attendance_drafts_created") };refresh() }
    }

    fun beginFace(purpose: String, siteId: String? = null) {
        if (_state.value.busy || _state.value.loading || "self.clock" !in _state.value.boot?.permissions.orEmpty() || purpose !in setOf("enroll", "clock_in", "clock_out")) return
        faceFlowGeneration++
        _state.update { it.copy(facePurpose = purpose, faceSession = null, faceSiteId = if (purpose == "clock_out") siteId else null, photo = null, faceScreen = true, faceSites = FaceSitePickerState()) }
        if (purpose == "enroll") {
            val flow = faceFlowGeneration; val generation = authGeneration; val company = company()
            facePreparationJob = launch(busy = true) {
                val lease = attendanceRuntime.coordinator.current() ?: throw ApiException("sign_in_required", 401)
                val session = attendanceRuntime.coordinator.withLease(lease) { client().faceSession(company, purpose, null) }
                requireFaceFlow(flow, generation, company)
                _state.update { it.copy(faceSession = session) }
            }
        }
    }

    private fun requireFaceFlow(flow: Long, generation: Long, companyId: String) {
        if (faceFlowGeneration != flow || authGeneration != generation || _state.value.boot?.company?.id != companyId || !_state.value.faceScreen) throw CancellationException("identity_changed")
    }

    fun refreshFaceSites(append: Boolean = false) {
        if (_state.value.busy || !_state.value.faceScreen || _state.value.facePurpose !in setOf("clock_in", "clock_out")) return
        val snapshot = _state.value
        if (append && snapshot.faceSites.discovery?.snapshot == null) return
        val flow = faceFlowGeneration; val generation = authGeneration; val company = company()
        facePreparationJob = launch(busy = true) {
            val lease = attendanceRuntime.coordinator.current() ?: throw ApiException("sign_in_required", 401)
            _state.update { it.copy(faceSites = if (append) it.faceSites.copy(loading = true) else FaceSitePickerState(loading = true)) }
            try {
                val location = if (append) requireNotNull(snapshot.faceSites.location) else captureFaceLocation()
                attendanceRuntime.coordinator.requireCurrent(lease); requireFaceFlow(flow, generation, company)
                val config = client().attendanceConfiguration(company)
                require(config.personId == lease.identity.personId) { "identity_changed" }
                attendanceRuntime.coordinator.requireCurrent(lease); requireFaceFlow(flow, generation, company)
                attendanceRuntime.update(config)
                if (snapshot.facePurpose == "clock_out") {
                    val open = config.openClock
                    val pending = config.pendingFaceClock.takeIf { open == null }
                    val siteId = open?.siteId ?: pending?.siteId ?: throw ApiException("clock_changed")
                    val businessDate = open?.businessDate ?: pending!!.businessDate
                    require(siteId == snapshot.faceSiteId && (open?.canClockOut != false)) { "clock_changed" }
                    val site = client().attendanceSites(company, businessDate, config.personId, id = siteId).items.singleOrNull { it.id == siteId } ?: throw ApiException("clock_changed")
                    attendanceRuntime.coordinator.requireCurrent(lease); requireFaceFlow(flow, generation, company)
                    _state.update { it.copy(attendanceConfiguration = config, faceSites = FaceSitePickerState(location = location, fixedClockOutSite = site, selectedId = site.id)) }
                } else {
                    require(config.openClock == null && config.pendingFaceClock == null && config.pendingFaceClockAmbiguous != true) { "clock_changed" }
                    val page = if (append) (snapshot.faceSites.discovery?.page ?: 0) + 1 else 1
                    val result = client().discoverFaceSites(company, lease.identity.personId, location.toAttendanceLocation(), page)
                    attendanceRuntime.coordinator.requireCurrent(lease); requireFaceFlow(flow, generation, company)
                    val merged = mergeFaceSitePages(if (append) snapshot.faceSites.discovery else null, result)
                    val selected = if (append) snapshot.faceSites.selectedId else merged.recommendedSiteId?.takeIf { id -> merged.items.any { it.id == id && it.canRecommend } }
                    _state.update { it.copy(attendanceConfiguration = config, faceSites = FaceSitePickerState(discovery = merged, location = location, selectedId = selected)) }
                }
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) {
                requireFaceFlow(flow, generation, company)
                _state.update { it.copy(faceSites = it.faceSites.copy(discovery = null, selectedId = null, fixedClockOutSite = null, selectionExpired = true)) }
                throw e
            } finally {
                if (faceFlowGeneration == flow) _state.update { it.copy(faceSites = it.faceSites.copy(loading = false)) }
            }
        }
    }

    fun selectFaceSite(id: String) {
        val current = _state.value
        if (!current.busy && current.facePurpose == "clock_in" && current.faceSites.discovery?.let { result -> result.items.any { it.id == id && result.canSelect(it) } } == true) {
            _state.update { it.copy(faceSiteId = id, faceSites = it.faceSites.copy(selectedId = id)) }
        }
    }

    fun continueFaceAtSelectedSite() {
        val snapshot = _state.value
        if (snapshot.busy || !snapshot.faceSites.canContinue) return
        val purpose = snapshot.facePurpose ?: return
        val siteId = snapshot.faceSites.selectedId ?: return
        val flow = faceFlowGeneration; val generation = authGeneration; val company = company()
        facePreparationJob = launch(busy = true) {
            try {
                val lease = attendanceRuntime.coordinator.current() ?: throw ApiException("sign_in_required", 401)
                val evidence = freshFaceEvidence(purpose, siteId, company, flow, generation)
                val session = attendanceRuntime.coordinator.withLease(lease) { client().faceSession(company, purpose, siteId, evidence) }
                requireFaceFlow(flow, generation, company)
                _state.update { it.copy(faceSession = session, faceSiteId = siteId, photo = null) }
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) {
                requireFaceFlow(flow, generation, company)
                _state.update { it.copy(faceSession = null, faceSiteId = if (purpose == "clock_out") siteId else null, faceSites = it.faceSites.copy(discovery = null, selectedId = null, fixedClockOutSite = null, selectionExpired = true)) }
                throw e
            }
        }
    }

    private suspend fun captureFaceLocation(): com.workpasshub.android.location.LocationEvidence {
        faceLocationCapture = true
        return try { com.workpasshub.android.location.ForegroundLocationReader(getApplication()).capture() } finally { faceLocationCapture = false }
    }

    /** Both session creation and final verification use a fresh foreground fix and current clock/fence. */
    private suspend fun freshFaceEvidence(purpose: String, siteId: String, companyId: String, flow: Long, generation: Long): JsonObject {
        val lease = attendanceRuntime.coordinator.current() ?: throw ApiException("sign_in_required", 401)
        val config = client().attendanceConfiguration(companyId)
        require(config.personId == lease.identity.personId) { "identity_changed" }
        requireFaceFlow(flow, generation, companyId); attendanceRuntime.coordinator.requireCurrent(lease)
        attendanceRuntime.update(config)
        _state.update { it.copy(attendanceConfiguration = config) }
        val open = config.openClock
        val pending = config.pendingFaceClock.takeIf { open == null }
        if (purpose == "clock_out") require((open != null && open.siteId == siteId && open.canClockOut) || (pending != null && pending.siteId == siteId)) { "clock_changed" }
        if (purpose == "clock_in") require(open == null && pending == null && config.pendingFaceClockAmbiguous != true) { "clock_changed" }
        val date = open?.businessDate ?: pending?.businessDate ?: java.time.LocalDate.now(java.time.ZoneId.of(config.timezone)).toString()
        val site = client().attendanceSites(companyId, date, config.personId, id = siteId).items.singleOrNull { it.id == siteId } ?: throw ApiException("clock_changed")
        attendanceRuntime.coordinator.requireCurrent(lease); requireFaceFlow(flow, generation, companyId)
        val location = captureFaceLocation()
        attendanceRuntime.coordinator.requireCurrent(lease); requireFaceFlow(flow, generation, companyId)
        val event = AttendanceEventInput(UUID.randomUUID().toString(), open?.clientSessionId ?: open?.id ?: pending?.clientSessionId ?: UUID.randomUUID().toString(), lease.identity.personId, purpose, "", location.collectedAt,
            AttendanceDevice(attendanceRuntime.installationId, appVersion = BuildConfig.VERSION_NAME), location.toAttendanceLocation(), open?.id, open?.version, site.fence?.id, site.fence?.version)
        return JsonObject(event.fields().filterKeys { it != "kind" && it != "siteId" })
    }
    fun photoCaptured(bytes: ByteArray, sessionId: String) = _state.update { if (it.faceScreen && it.faceSession?.sessionId == sessionId) it.copy(photo = bytes) else it }
    fun retakePhoto() = _state.update { it.copy(photo = null) }
    fun closeFace() { if (!_state.value.faceSubmitting) { faceFlowGeneration++; facePreparationJob?.cancel(); _state.update { it.copy(faceScreen = false, faceSession = null, facePurpose = null, faceSiteId = null, photo = null, error = null, faceSites = FaceSitePickerState()) } } }
    internal fun openHeldFaceAttendance(eventId: String) {
        require(eventId.isNotBlank() && _state.value.boot?.company != null)
        _state.update { it.copy(faceScreen = false, photo = null, faceSession = null, facePurpose = null, faceSiteId = null, faceSites = FaceSitePickerState(), destination = Destination.HOME, attendanceOpen = true, message = null) }
        attendanceController.open(initialEventId = eventId)
    }
    fun cancelForegroundFaceCapture() {
        if (facePreparationJob?.isActive == true || faceLocationCapture) {
            faceFlowGeneration++; facePreparationJob?.cancel(); faceSubmissionJob?.cancel()
            _state.update { it.copy(photo = null, faceSession = null, faceSiteId = if (it.facePurpose == "clock_out") it.faceSiteId else null, faceSites = FaceSitePickerState(selectionExpired = true), faceSubmitting = false) }
        }
    }
    /** Employee withdraws face consent; the server erases the template and photo. */
    fun withdrawFace() {
        val profile = _state.value.face?.profile ?: return
        if (_state.value.busy || "self.clock" !in _state.value.boot?.permissions.orEmpty() || profile.status !in setOf("pending", "active")) return
        val company = company()
        launch(busy = true) {
            val lease = attendanceRuntime.coordinator.current() ?: throw ApiException("sign_in_required", 401)
            attendanceRuntime.coordinator.withLease(lease) { client().withdrawFace(company, profile.id, profile.version) }
            _state.update { it.copy(message = "face_withdrawn") }
            loadDestination()
        }
    }
    fun submitFace(consent: Boolean) { faceSubmissionJob = launch(busy = true) {
        val snapshot = _state.value
        val flow = faceFlowGeneration; val generation = authGeneration; val companyId = company()
        val session = snapshot.faceSession ?: throw IllegalArgumentException("face_session_expired")
        val bytes = snapshot.photo ?: throw IllegalArgumentException("capture_required")
        if (System.currentTimeMillis() > session.expiresAt) throw IllegalArgumentException("face_session_expired")
        if (session.purpose == "enroll" && !consent) throw IllegalArgumentException("consent_required")
        _state.update { it.copy(faceSubmitting = true) }
        try {
            val evidence = if (session.purpose != "enroll") {
                val siteId = requireNotNull(snapshot.faceSiteId) { "select_person_site" }
                freshFaceEvidence(session.purpose, siteId, companyId, flow, generation)
            } else null
            requireFaceFlow(flow, generation, companyId)
            val result = client().submitFace(companyId, session, Base64.encodeToString(bytes, Base64.NO_WRAP), consent, evidence)
            requireFaceFlow(flow, generation, companyId)
            if (session.purpose != "enroll" && !result.accepted && result.attendance == null) throw ApiException("face_not_accepted")
            val receipt = result.attendance?.receipt
            val reviewEventId = pendingFaceReviewEvent(result)
            val message = if (session.purpose == "enroll") "enrollment_pending" else receipt?.let { "attendance_receipt:${it.disposition}" } ?: "clock_saved"
            if (reviewEventId != null) openHeldFaceAttendance(reviewEventId)
            else {
                _state.update { it.copy(faceScreen = false, photo = null, faceSession = null, facePurpose = null, faceSiteId = null, faceSites = FaceSitePickerState(), destination = Destination.HOME, attendanceOpen = false, message = message) }
                loadDestination()
            }
        } catch (e: Exception) {
            if (faceFlowGeneration == flow) _state.update { it.copy(faceSession = null, faceSiteId = if (it.facePurpose == "clock_out") snapshot.faceSiteId else null, photo = null, faceSites = FaceSitePickerState(selectionExpired = true)) }
            throw e
        } finally { _state.update { it.copy(faceSubmitting = false) } }
    } }

    private fun launch(busy: Boolean = false, block: suspend () -> Unit): Job = viewModelScope.launch {
        if (busy && _state.value.busy) return@launch
        _state.update { it.copy(loading = !busy, busy = busy || it.busy, error = null, errorLanguage = null) }
        try { block() } catch (e: CancellationException) { throw e } catch (e: Exception) {
            if (e is ApiException && e.reasonCode == "employee_password_change_required") {
                tenantLogin.requirePasswordChange()
                _state.update { WorkPassState(serverUrl = it.serverUrl) }
            } else if (e is ApiException && e.status == 401 && (_state.value.boot != null || !busy)) {
                invalidateSessionReads()
                api?.clearSession()
                attendanceController.clear(); attendanceRuntime.pause()
                conflictController.clear()
                scheduleController.clear()
                _state.update { WorkPassState(serverUrl = it.serverUrl, error = "session_expired") }
            } else _state.update { it.copy(error = when {
                e is ApiException -> e.message?.take(ApiException.MESSAGE_LIMIT) ?: "request_failed"
                e is java.io.IOException -> "request_failed"
                e is kotlinx.serialization.SerializationException -> "invalid_response"
                else -> e.message?.take(300) ?: "request_failed"
            }, errorLanguage = (e as? ApiException)?.responseLanguage) }
        } finally { _state.update { it.copy(loading = false, busy = if (busy) false else it.busy) } }
    }
}

/** A transport failure or an unusable response after dispatch cannot establish whether a write committed. */
internal fun leaveWithdrawalOutcomeUncertain(error: Exception): Boolean = when (error) {
    is ApiException -> error.status == 408 || error.status !in 400..499
    is java.io.IOException, is kotlinx.serialization.SerializationException -> true
    else -> false
}

/** Only a server-saved, held attendance receipt has a reviewable event. */
internal fun pendingFaceReviewEvent(result: FaceResult): String? =
    result.attendance?.receipt?.let { receipt ->
        receipt.eventId?.takeIf { it.isNotBlank() && receipt.disposition == "review_required" }
    }

object TimeValidation {
    fun validate(draft: TimeDraft): String? {
        if (draft.personId.isBlank() || draft.siteId.isBlank()) return "select_person_site"
        if (runCatching { java.time.LocalDate.parse(draft.date) }.isFailure) return "invalid_date"
        val normal = draft.normalMinutes.toIntOrNull() ?: return "invalid_minutes"
        val overtime = draft.otMinutes.toIntOrNull() ?: return "invalid_minutes"
        val breaks = draft.breakMinutes.toIntOrNull() ?: return "invalid_minutes"
        if (normal < 0 || overtime < 0 || breaks < 0 || normal + overtime > 1440 || breaks > 1440) return "invalid_minutes"
        if (draft.startTime.isBlank() && draft.endTime.isBlank()) return if (breaks == 0) null else "break_requires_time"
        val pattern = Regex("^([01]\\d|2[0-3]):[0-5]\\d$")
        if (!pattern.matches(draft.startTime) || !(pattern.matches(draft.endTime) || draft.endTime == "24:00")) return "invalid_interval"
        fun minutes(value: String) = value.take(2).toInt() * 60 + value.takeLast(2).toInt()
        val span = minutes(draft.endTime) - minutes(draft.startTime)
        if (span <= 0 || breaks > span) return "invalid_interval"
        if (normal + overtime != span - breaks) return "minutes_mismatch"
        return null
    }
}
