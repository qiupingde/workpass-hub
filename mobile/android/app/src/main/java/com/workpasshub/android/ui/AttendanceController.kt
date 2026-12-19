package com.workpasshub.android.ui

import com.workpasshub.android.BuildConfig
import com.workpasshub.android.data.*
import com.workpasshub.android.data.attendance.*
import com.workpasshub.android.location.LocationReader
import com.workpasshub.android.sync.AttendanceRuntime
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import kotlinx.serialization.json.*
import java.time.*
import java.util.UUID

enum class AttendanceTab { CLOCK, EVENTS, DAYS, CORRECTIONS, QUEUE }
data class CorrectionDraft(val personId: String, val businessDate: String, val fingerprint: String, val operations: List<JsonObject> = emptyList(), val reason: String = "", val attachments: List<AttendanceAttachment> = emptyList(), val idempotencyKey: String = UUID.randomUUID().toString(), val evidence: List<AttendanceEvent> = emptyList())
data class AttendanceViewState(
    val companyId: String, val companyName: String, val offline: Boolean = false, val loading: Boolean = false, val error: String? = null,
    val tab: AttendanceTab = AttendanceTab.CLOCK, val configuration: AttendanceConfiguration? = null,
    val month: String = singaporeMonth(), val personId: String? = null, val people: Page<AttendancePerson> = Page(), val peopleSearch: String = "",
    val sites: Page<AttendanceSite> = Page(), val siteId: String = "", val queue: List<OutboxRecord> = emptyList(),
    val events: Page<AttendanceEvent> = Page(), val event: AttendanceEvent? = null, val pendingEventId: String? = null,
    val days: AttendanceMonth? = null, val day: AttendanceDay? = null,
    val corrections: AttendanceCorrectionPage = AttendanceCorrectionPage(), val correctionScope: String = "mine", val correction: AttendanceCorrection? = null,
    val reviewDraftId: String? = null, val reviewDraftVersion: Int? = null, val reviewDraftReason: String = "",
    val draft: CorrectionDraft? = null, val calculation: JsonObject? = null, val lastLocation: AttendanceLocation? = null,
    val message: String? = null,
)

internal fun withAttendanceCorrection(state: AttendanceViewState, data: AttendanceCorrection): AttendanceViewState {
    val keep = state.reviewDraftId == data.id && state.reviewDraftVersion == data.version && (data.canReview || (data.canReject ?: data.canReview))
    return state.copy(correction = data, reviewDraftId = data.id, reviewDraftVersion = data.version, reviewDraftReason = if (keep) state.reviewDraftReason else "")
}

data class LocalAttendanceClock(val clientSessionId: String, val siteId: String, val onBreak: Boolean, val serverClockId: String? = null, val serverVersion: Int? = null, val pending: Boolean = false)
/** Only local pending evidence changes the local projection. A rejected receipt never opens a clock. */
fun localAttendanceClock(open: AttendanceOpenClock?, rows: List<OutboxRecord>): LocalAttendanceClock? {
    var clock = open?.let { LocalAttendanceClock(it.clientSessionId ?: it.id, it.siteId, it.breakState == "on_break", it.id, it.version) }
    rows.filter { it.state == OutboxState.PENDING || it.state == OutboxState.SENDING }.sortedBy { it.sequence }.forEach { row ->
        val event = row.input()
        when (event.kind) {
            "clock_in" -> if (clock == null) clock = LocalAttendanceClock(event.clientSessionId, event.siteId, false, pending = true)
            "clock_out" -> if (clock?.clientSessionId == event.clientSessionId) clock = null
            "break_start" -> if (clock?.clientSessionId == event.clientSessionId) clock = clock?.copy(onBreak = true, pending = true)
            "break_end" -> if (clock?.clientSessionId == event.clientSessionId) clock = clock?.copy(onBreak = false, pending = true)
        }
    }
    return clock
}

class AttendanceController(
    private val scope: CoroutineScope, val runtime: AttendanceRuntime, private val client: () -> WorkPassApi,
    private val boot: () -> Bootstrap?, private val unauthorized: () -> Unit,
) {
    var onWorkLimitOperation: ((com.workpasshub.android.data.worklimit.LimitOperation, Boolean) -> Unit)? = null
    private val mutable = MutableStateFlow<AttendanceViewState?>(null)
    val state = mutable.asStateFlow()
    private var generation = 0L
    private var job: Job? = null
    private var capturingLocation = false
    private val keys = mutableMapOf<String, String>()
    init {
        scope.launch { runtime.outbox.revision.collect { reloadQueue() } }
        scope.launch { runtime.activeContext.collect { context ->
            val old = mutable.value ?: return@collect
            if (context?.identity?.companyId == old.companyId && old.configuration?.personId == context.identity.personId) mutable.value = old.copy(configuration = context.configuration ?: old.configuration)
            reloadQueue()
        } }
    }
    fun clear() { generation++; job?.cancel(); mutable.value = null; keys.clear() }
    fun cancelForegroundCapture() {
        if (capturingLocation) { generation++; job?.cancel(); capturingLocation = false; mutable.value = mutable.value?.copy(loading = false) }
    }
    fun open(offline: Boolean = false, initialEventId: String? = null) {
        clear()
        val saved = runtime.activeContext.value
        val company = boot()?.company
        if (company == null && saved == null) return
        val zone = ZoneId.of(company?.timezone ?: saved!!.timezone)
        mutable.value = AttendanceViewState(company?.id ?: saved!!.identity.companyId, company?.name ?: saved!!.companyName, offline,
            configuration = saved?.configuration, month = YearMonth.now(zone).toString(), personId = boot()?.membership?.personId ?: saved?.identity?.personId,
            sites = Page(saved?.siteDetails ?: emptyList()), siteId = saved?.configuration?.openClock?.siteId ?: saved?.sites?.firstOrNull()?.id.orEmpty(),
            tab = if (!offline && initialEventId != null) AttendanceTab.EVENTS else AttendanceTab.CLOCK,
            pendingEventId = initialEventId.takeUnless { offline })
        reloadQueue()
        if (!offline) refresh()
    }
    private fun valid(ticket: Long, company: String) = generation == ticket && mutable.value?.companyId == company
    private fun request(block: suspend (Long, String) -> Unit) {
        val old = mutable.value ?: return
        val ticket = ++generation; job?.cancel()
        mutable.value = old.copy(loading = true, error = null)
        job = scope.launch {
            try { block(ticket, old.companyId) }
            catch (e: CancellationException) { throw e }
            catch (e: Exception) {
                if (valid(ticket, old.companyId)) {
                    val status = (e as? ApiException)?.status
                    if (status == 401) { clear(); unauthorized() }
                    else mutable.value = mutable.value!!.let { current ->
                        val cleaned = if (status in listOf(403, 404)) current.copy(configuration = null, sites = Page(), event = null, correction = null, reviewDraftId = null, reviewDraftVersion = null, reviewDraftReason = "", draft = null, days = null, day = null, events = Page(), calculation = null, corrections = AttendanceCorrectionPage(), people = Page()) else if (status == 409) current.copy(calculation = null) else current
                        cleaned.copy(error = if (e is ApiException) e.reasonCode ?: e.message?.take(ApiException.MESSAGE_LIMIT) ?: "request_failed" else if (e is java.io.IOException) "request_failed" else e.message?.take(200) ?: "request_failed")
                    }
                }
            } finally { if (valid(ticket, old.companyId)) mutable.value = mutable.value!!.copy(loading = false) }
        }
    }
    fun dismissError() { mutable.value = mutable.value?.copy(error = null, message = null) }
    private fun key(action: String): String = keys.getOrPut(action) { UUID.randomUUID().toString() }
    fun refresh() {
        val before = mutable.value ?: return
        if (before.offline) { reloadQueue(); return }
        request { ticket, company ->
            val config = client().attendanceConfiguration(company)
            if (!valid(ticket, company)) return@request
            val person = before.personId ?: config.personId
            mutable.value = mutable.value!!.copy(configuration = config, personId = person)
            runtime.update(config)
            if (config.canReadTeam) {
                val people: Page<AttendancePerson> = client().attendanceRead(company, "people", mapOf("month" to before.month, "search" to before.peopleSearch, "pageSize" to "20"))
                if (!valid(ticket, company)) return@request
                mutable.value = mutable.value!!.copy(people = people)
            }
            if (config.personId != null) {
                val today = LocalDate.now(ZoneId.of(config.timezone)).toString()
                val sites = client().attendanceSites(company, today, config.personId)
                if (!valid(ticket, company)) return@request
                mutable.value = mutable.value!!.copy(sites = sites, siteId = config.openClock?.siteId ?: before.siteId.takeIf { id -> sites.items.any { it.id == id } } ?: sites.items.firstOrNull()?.id.orEmpty())
                runtime.update(config, sites.items)
            }
            val target = mutable.value?.pendingEventId
            if (target != null) {
                val event: AttendanceEvent = client().attendanceRead(company, "event", mapOf("id" to target))
                require(event.id == target)
                if (valid(ticket, company)) {
                    mutable.value = mutable.value!!.copy(event = event, pendingEventId = null, personId = event.personId, month = event.businessDate.take(7))
                    readTab(ticket, company)
                }
            } else readTab(ticket, company)
        }
    }
    private suspend fun readTab(ticket: Long, company: String, page: Int = 1) {
        val current = mutable.value ?: return
        val params = mapOf("personId" to current.personId, "month" to current.month, "page" to "$page", "pageSize" to "20")
        when (current.tab) {
            AttendanceTab.EVENTS -> if (current.personId != null) { val data: Page<AttendanceEvent> = client().attendanceRead(company, "events", params); if (valid(ticket, company)) mutable.value = mutable.value!!.copy(events = data) }
            AttendanceTab.DAYS -> if (current.personId != null) { val data: AttendanceMonth = client().attendanceRead(company, "days", params); if (valid(ticket, company)) mutable.value = mutable.value!!.copy(days = data) }
            AttendanceTab.CORRECTIONS -> { val data: AttendanceCorrectionPage = client().attendanceRead(company, "corrections", params + ("scope" to current.correctionScope)); if (valid(ticket, company)) mutable.value = mutable.value!!.copy(corrections = data) }
            else -> Unit
        }
        reloadQueue()
    }
    private fun reloadQueue() {
        val current = mutable.value ?: return
        val identity = runtime.coordinator.current()?.identity?.takeIf { it.companyId == current.companyId } ?: run { mutable.value = current.copy(queue = emptyList()); return }
        val ticket = generation
        scope.launch {
            try {
                val rows = withContext(Dispatchers.IO) { runtime.outbox.list(identity) }
                if (valid(ticket, identity.companyId) && runtime.coordinator.current()?.identity == identity) mutable.value = mutable.value!!.copy(queue = rows)
            } catch (_: Exception) { if (valid(ticket, identity.companyId)) mutable.value = mutable.value!!.copy(error = "attendance_queue_unreadable") }
        }
    }
    fun selectTab(tab: AttendanceTab) {
        val current = mutable.value ?: return
        if (current.loading || current.offline && tab !in listOf(AttendanceTab.CLOCK, AttendanceTab.QUEUE)) return
        mutable.value = current.copy(tab = tab, event = null, pendingEventId = null, correction = null, reviewDraftId = null, reviewDraftVersion = null, reviewDraftReason = "", draft = null, day = null, calculation = null)
        if (tab == AttendanceTab.QUEUE || current.offline) reloadQueue() else if (tab == AttendanceTab.CLOCK) refresh() else request { ticket, company -> readTab(ticket, company) }
    }
    fun selectMonth(month: String) { if (runCatching { YearMonth.parse(month) }.isFailure) return; mutable.value = mutable.value?.copy(month = month, personId = mutable.value?.configuration?.personId, day = null, event = null, correction = null, reviewDraftId = null, reviewDraftVersion = null, reviewDraftReason = "", calculation = null); refresh() }
    fun selectPerson(id: String) { mutable.value = mutable.value?.copy(personId = id, day = null, event = null, correction = null, reviewDraftId = null, reviewDraftVersion = null, reviewDraftReason = "", calculation = null); request { ticket, company -> readTab(ticket, company) } }
    fun peoplePage(page: Int, search: String) = request { ticket, company ->
        val data: Page<AttendancePerson> = client().attendanceRead(company, "people", mapOf("month" to mutable.value!!.month, "search" to search, "page" to "$page", "pageSize" to "20"))
        if (valid(ticket, company)) mutable.value = mutable.value!!.copy(people = data, peopleSearch = search)
    }
    fun sitePage(page: Int) = request { ticket, company ->
        val config = mutable.value!!.configuration ?: return@request
        val data = client().attendanceSites(company, LocalDate.now(ZoneId.of(config.timezone)).toString(), config.personId, page)
        if (valid(ticket, company)) mutable.value = mutable.value!!.copy(sites = data)
    }
    fun selectSite(id: String) { mutable.value = mutable.value?.copy(siteId = id) }
    fun page(page: Int) = request { ticket, company -> readTab(ticket, company, page.coerceAtLeast(1)) }
    fun correctionScope(scope: String) { mutable.value = mutable.value?.copy(correctionScope = scope, correction = null); selectTab(AttendanceTab.CORRECTIONS) }
    fun detail(id: String) { mutable.value = mutable.value?.copy(event = null); request { ticket, company -> val data: AttendanceEvent = client().attendanceRead(company, "event", mapOf("id" to id)); require(data.id == id); if (valid(ticket, company)) mutable.value = mutable.value!!.copy(event = data) } }
    fun setCorrectionReviewReason(value: String) { mutable.value = mutable.value?.let { current -> current.correction?.let { current.copy(reviewDraftId = it.id, reviewDraftVersion = it.version, reviewDraftReason = value.take(1000)) } ?: current } }
    fun correction(id: String) { mutable.value = mutable.value?.let { current -> if (current.reviewDraftId == id) current.copy(correction = null) else current.copy(correction = null, reviewDraftId = null, reviewDraftVersion = null, reviewDraftReason = "") }; request { ticket, company -> val data: AttendanceCorrection = client().attendanceRead(company, "correction", mapOf("id" to id)); require(data.id == id); if (valid(ticket, company)) mutable.value = withAttendanceCorrection(mutable.value!!, data) } }
    fun backDetail() {
        val current = mutable.value ?: return
        if (current.draft == null && current.event != null && current.correction != null) {
            val correctionId = current.correction.id
            mutable.value = current.copy(event = null)
            // Re-read authority and version before the reviewer can act again.
            correction(correctionId)
        } else mutable.value = current.copy(event = null, correction = null, reviewDraftId = null, reviewDraftVersion = null, reviewDraftReason = "", day = null, draft = null, calculation = null)
    }
    fun selectDay(day: AttendanceDay) { mutable.value = mutable.value?.copy(day = day, calculation = null) }
    fun openSavedCalculation(day: AttendanceDay) {
        val current = mutable.value ?: return
        val id = day.latestCalculationId ?: return
        if (current.offline || current.day?.personId != day.personId || current.day.businessDate != day.businessDate || day.status == "outside_scope") return
        mutable.value = current.copy(calculation = null)
        request { ticket, company ->
            val result = client().attendanceSavedCalculation(company, day.personId, day.businessDate, id)
            if (valid(ticket, company)) mutable.value = mutable.value!!.copy(calculation = result)
        }
    }
    fun sync() = request { ticket, company ->
        val lease = runtime.coordinator.current() ?: throw ApiException("sign_in_required", 401)
        runtime.drain(lease.identity.scopeKey)
        if (valid(ticket, company)) { mutable.value = mutable.value!!.copy(configuration = runtime.activeContext.value?.configuration ?: mutable.value!!.configuration, error = runtime.syncIssue.value); reloadQueue() }
    }
    fun record(kind: String, location: LocationReader) = request { ticket, company ->
        val before = mutable.value!!
        val config = before.configuration ?: throw IllegalArgumentException("attendance_configuration_required")
        val lease = runtime.coordinator.current() ?: throw ApiException("sign_in_required", 401)
        require(lease.identity.companyId == company && config.personId == lease.identity.personId && config.canRecordOwn && config.manualEnabled)
        val clock = localAttendanceClock(config.openClock, before.queue)
        require(kind in listOf("clock_in", "clock_out", "break_start", "break_end"))
        require(if (kind == "clock_in") clock == null else clock != null) { "clock_changed" }
        require(kind != "break_start" || clock?.onBreak == false)
        require(kind != "break_end" || clock?.onBreak == true)
        require(kind != "clock_out" || clock?.onBreak == false) { "clock_changed" }
        if (clock != null && !clock.pending) require(when (kind) { "clock_out" -> config.openClock?.canClockOut == true; "break_start" -> config.openClock?.canStartBreak == true; "break_end" -> config.openClock?.canEndBreak == true; else -> true }) { "clock_changed" }
        val site = clock?.siteId ?: before.siteId
        require(site.isNotBlank()) { "select_person_site" }
        capturingLocation = true
        val evidence = try { location.capture() } finally { capturingLocation = false }
        runtime.coordinator.requireCurrent(lease)
        if (!valid(ticket, company)) return@request
        val offline = before.offline || !runtime.networkAvailable() || clock?.pending == true
        require(!offline || config.offlineEnabled) { "attendance_offline_disabled" }
        val fence = before.sites.items.find { it.id == site }?.fence
        val event = AttendanceEventInput(UUID.randomUUID().toString(), clock?.clientSessionId ?: UUID.randomUUID().toString(), lease.identity.personId, kind, site,
            evidence.collectedAt, AttendanceDevice(runtime.installationId, appVersion = BuildConfig.VERSION_NAME), evidence.toAttendanceLocation(), clock?.serverClockId, clock?.serverVersion, fence?.id, fence?.version)
        runtime.enqueue(event, offline)
        if (valid(ticket, company)) mutable.value = mutable.value!!.copy(lastLocation = event.location, message = "attendance_saved_on_device", tab = AttendanceTab.QUEUE)
        reloadQueue()
        // Worker is constrained to network availability; no optimistic server-success message here.
    }
    fun beginCorrection(day: AttendanceDay) = request { ticket, company ->
        require(day.canRequestCorrection && day.sourceFingerprint != null)
        val sites = client().attendanceSites(company, day.businessDate, day.personId)
        if (valid(ticket, company)) mutable.value = mutable.value!!.copy(draft = CorrectionDraft(day.personId, day.businessDate, day.sourceFingerprint!!), sites = sites, siteId = sites.items.firstOrNull()?.id.orEmpty())
    }
    fun correctEvent(event: AttendanceEvent, operation: String) = request { ticket, company ->
        // Another reviewer may have changed same-day outcomes while this detail was open.
        // Build the draft from a fresh event; the server still guards later races.
        val currentEvent: AttendanceEvent = client().attendanceRead(company, "event", mapOf("id" to event.id))
        require(currentEvent.id == event.id && currentEvent.personId == event.personId && currentEvent.businessDate == event.businessDate && currentEvent.canRequestCorrection) { "clock_changed" }
        val days: AttendanceMonth = client().attendanceRead(company, "days", mapOf("personId" to currentEvent.personId, "month" to currentEvent.businessDate.take(7)))
        val day = days.days.single { it.businessDate == currentEvent.businessDate }
        val op = buildJsonObject { put("kind", operation); put("eventId", currentEvent.id); put("outcomeVersion", currentEvent.outcomeVersion) }
        val parent = if (operation == "accept_evidence" && currentEvent.pendingClockInEventId != null) {
            val value: AttendanceEvent = client().attendanceRead(company, "event", mapOf("id" to currentEvent.pendingClockInEventId))
            require(value.id == currentEvent.pendingClockInEventId && value.personId == currentEvent.personId && value.sessionKey == currentEvent.sessionKey && value.businessDate == currentEvent.businessDate && value.kind == "clock_in" && value.effective?.excluded != true) { "clock_changed" }
            require(value.disposition in listOf("accepted", "review_required")) { "clock_changed" }
            value.takeIf { it.disposition == "review_required" }
        } else null
        val parentOp = parent?.let { buildJsonObject { put("kind", "accept_evidence"); put("eventId", it.id); put("outcomeVersion", it.outcomeVersion) } }
        val sites = client().attendanceSites(company, day.businessDate, day.personId)
        if (valid(ticket, company)) mutable.value = mutable.value!!.copy(draft = CorrectionDraft(day.personId, day.businessDate, requireNotNull(day.sourceFingerprint), if (operation == "replace_event") emptyList() else listOfNotNull(parentOp, op), evidence = listOfNotNull(parent, currentEvent)), day = day, event = currentEvent, sites = sites, siteId = currentEvent.siteId)
    }
    fun draftReason(reason: String) { mutable.value = mutable.value?.let { it.copy(draft = it.draft?.copy(reason = reason.take(1000))) } }
    fun removeOperation(index: Int) { mutable.value = mutable.value?.let { state -> state.copy(draft = state.draft?.let { it.copy(operations = it.operations.filterIndexed { i, _ -> i != index }) }) } }
    fun addOperation(kind: String, eventKind: String, localTime: String, sessionKey: String, siteId: String) {
        val current = mutable.value ?: return
        val draft = current.draft ?: return
        try {
            require(draft.operations.size < (current.configuration?.limits?.maxCorrectionOperations ?: 12))
            val op = if (kind == "confirm_not_worked") buildJsonObject { put("kind", kind); put("businessDate", draft.businessDate) }
            else {
                val local = LocalDateTime.parse(localTime.replace(' ', 'T'))
                val zone = ZoneId.of(current.configuration!!.timezone)
                require(zone.rules.getValidOffsets(local).size == 1) { "attendance_time_ambiguous" }
                require(siteId.isNotBlank())
                buildJsonObject {
                    put("kind", kind); put("eventKind", eventKind); put("siteId", siteId); put("occurredAt", local.atZone(zone).toInstant().toEpochMilli())
                    if (kind == "replace_event") { val event = requireNotNull(current.event); put("eventId", event.id); put("outcomeVersion", event.outcomeVersion) }
                    else { put("clientRef", UUID.randomUUID().toString()); put("sessionKey", sessionKey) }
                }
            }
            mutable.value = current.copy(draft = draft.copy(operations = draft.operations + op))
        } catch (_: Exception) { mutable.value = current.copy(error = "attendance_invalid_correction") }
    }
    fun upload(filename: String, mime: String, bytes: ByteArray) = request { ticket, company ->
        val draft = mutable.value!!.draft ?: return@request
        require(draft.attachments.size < 3)
        val id = key("upload:${draft.idempotencyKey}:$filename:$mime:${com.workpasshub.android.data.attendance.payloadHash(bytes)}")
        val attachment = client().uploadAttendanceFile(company, draft.personId, draft.businessDate, "correction", id, filename, mime, bytes)
        if (valid(ticket, company)) mutable.value = mutable.value!!.copy(draft = draft.copy(attachments = (draft.attachments + attachment).distinctBy { it.id }))
    }
    fun removeAttachment(id: String) { mutable.value = mutable.value?.let { it.copy(draft = it.draft?.let { draft -> draft.copy(attachments = draft.attachments.filter { item -> item.id != id }) }) } }
    fun submitCorrection() = request { ticket, company ->
        val draft = mutable.value!!.draft ?: return@request
        require(draft.reason.isNotBlank() && draft.operations.isNotEmpty()) { "attendance_reason_required" }
        val result = client().attendanceCommand(company, "correction.submit", buildJsonObject {
            put("personId", draft.personId); put("businessDate", draft.businessDate); put("sourceFingerprint", draft.fingerprint)
            put("operations", JsonArray(draft.operations)); put("reason", draft.reason); put("attachmentIds", JsonArray(draft.attachments.map { JsonPrimitive(it.id) })); put("idempotencyKey", draft.idempotencyKey)
        })
        val id = result.jsonObject["id"]!!.jsonPrimitive.content
        val detail: AttendanceCorrection = client().attendanceRead(company, "correction", mapOf("id" to id))
        if (valid(ticket, company)) mutable.value = mutable.value!!.copy(draft = null, event = null, day = null, tab = AttendanceTab.CORRECTIONS, correction = detail)
    }
    fun decide(correction: AttendanceCorrection, decision: String, reason: String) = request { ticket, company ->
        require(when (decision) { "cancel" -> correction.canCancel; "approved" -> correction.canReview; "rejected" -> correction.canReject ?: correction.canReview; else -> false })
        if (decision != "cancel") require(reason.isNotBlank()) { "attendance_reason_required" }
        client().attendanceCommand(company, if (decision == "cancel") "correction.cancel" else "correction.review", buildJsonObject {
            put("id", correction.id); put("version", correction.version); put("idempotencyKey", key("${correction.id}:${correction.version}:$decision:$reason"))
            if (decision != "cancel") { put("decision", decision); put("reason", reason) }
        })
        val detail: AttendanceCorrection = client().attendanceRead(company, "correction", mapOf("id" to correction.id))
        if (valid(ticket, company)) mutable.value = withAttendanceCorrection(mutable.value!!, detail)
    }
    fun placeholder(day: AttendanceDay, cancel: Boolean, reason: String) = request { ticket, company ->
        require(reason.isNotBlank())
        client().attendanceCommand(company, if (cancel) "placeholder.cancel" else "placeholder.create", buildJsonObject {
            if (cancel) { require(day.canCancelPlaceholder); put("id", day.id); put("version", day.version) }
            else { require(day.canCreatePlaceholder); put("personId", day.personId); put("businessDate", day.businessDate) }
            put("reason", reason); put("idempotencyKey", key("placeholder:${day.personId}:${day.businessDate}:${day.version}:$cancel:$reason"))
        })
        readTab(ticket, company)
        if (valid(ticket, company)) mutable.value = mutable.value!!.copy(day = mutable.value!!.days?.days?.find { it.businessDate == day.businessDate })
    }
    fun calculate(day: AttendanceDay, early: Boolean, late: Boolean) = request { ticket, company ->
        val result = client().attendanceCommand(company, "calculation.preview", buildJsonObject { put("personId", day.personId); put("businessDate", day.businessDate); put("earlyOvertimeConfirmed", early); put("lateOvertimeConfirmed", late) }).jsonObject
        if (valid(ticket, company)) mutable.value = mutable.value!!.copy(calculation = result)
    }
    fun saveCalculation(drafts: Boolean = false) = request { ticket, company ->
        val data = mutable.value!!.calculation ?: return@request
        val fingerprint = data.getValue("sourceFingerprint").jsonPrimitive.content
        val result = if (drafts) {
            require(data["canCreateDrafts"]?.jsonPrimitive?.booleanOrNull == true)
            val original=buildJsonObject { put("calculationId",data.getValue("id"));put("expectedFingerprint",fingerprint) }
            if(onWorkLimitOperation!=null) {onWorkLimitOperation!!.invoke(com.workpasshub.android.data.worklimit.LimitOperation.from("attendance.drafts.create",original),true);return@request}
            client().attendanceCommand(company, "drafts.create", JsonObject(original+("idempotencyKey" to JsonPrimitive(key("drafts:$fingerprint")))))
        } else {
            require(data["canSave"]?.jsonPrimitive?.booleanOrNull == true)
            client().attendanceCommand(company, "calculation.save", buildJsonObject { listOf("personId", "businessDate", "earlyOvertimeConfirmed", "lateOvertimeConfirmed").forEach { put(it, data.getValue(it)) }; put("expectedFingerprint", fingerprint); put("idempotencyKey", key("calculation:$fingerprint")) })
        }
        if (!drafts) { val saved: JsonObject = client().attendanceRead(company, "calculation", mapOf("id" to result.jsonObject.getValue("id").jsonPrimitive.content)); if (valid(ticket, company)) mutable.value = mutable.value!!.copy(calculation = saved) }
        else if (valid(ticket, company)) mutable.value = mutable.value!!.copy(message = "attendance_drafts_created")
    }
    fun download(item: AttendanceAttachment, save: suspend (ByteArray) -> Unit) = request { ticket, company ->
        require(item.canDownload)
        val bytes = client().attendanceFile(company, item.id)
        require(bytes.size.toLong() == item.size && payloadHash(bytes).equals(item.sha256, ignoreCase = true)) { "attendance_attachment_invalid" }
        if (valid(ticket, company)) save(bytes)
    }
}
