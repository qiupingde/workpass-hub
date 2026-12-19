package com.workpasshub.android.ui.roster

import com.workpasshub.android.data.*
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import kotlinx.serialization.json.*
import java.time.LocalDate

data class RosterIdentity(val server: String, val user: String, val company: String, val membership: Membership?, val permissions: List<String>)
enum class RosterView { DAY, SOURCE, HISTORY, SNAPSHOT, CALCULATION }
data class RosterViewState(
    val identity: RosterIdentity, val companyName: String, val personId: String, val businessDate: String, val timezone: String,
    val view: RosterView = RosterView.DAY, val returnTo: RosterView? = null,
    val day: RosterDay? = null, val source: RosterSourceDetail? = null, val history: Page<RosterHistoryEntry> = Page(),
    val snapshot: ScheduleSnapshot? = null, val calculation: JsonObject? = null,
    val recordId: String? = null, val recordType: String? = null,
    val loading: Boolean = false, val error: String? = null, val unavailable: Boolean = false,
)

/** Read-only roster projections. No team/plan administration or historical capability replay. */
class RosterController(
    private val scope: CoroutineScope, private val client: () -> WorkPassApi,
    private val bootstrap: () -> Bootstrap?, private val unauthorized: () -> Unit,
    private val accessDenied: () -> Unit = {},
) {
    private val mutable = MutableStateFlow<RosterViewState?>(null)
    val state = mutable.asStateFlow()
    private var generation = 0L
    private var job: Job? = null
    private fun identity(): RosterIdentity? = bootstrap()?.let { boot -> boot.company?.let { RosterIdentity(client().server.toString(), boot.user.id, it.id, boot.membership, boot.permissions.sorted()) } }
    private fun valid(ticket: Long, id: RosterIdentity) = generation == ticket && mutable.value?.identity == id && identity() == id
    fun clear() { generation++; job?.cancel(); job = null; mutable.value = null }
    fun dismissError() { mutable.value = mutable.value?.copy(error = null) }
    private fun begin(person: String, date: String, view: RosterView): Boolean {
        val boot = bootstrap() ?: return false
        val id = identity() ?: return false
        if (person.isBlank() || runCatching { LocalDate.parse(date) }.isFailure) return false
        clear(); mutable.value = RosterViewState(id, boot.company!!.name, person, date, boot.company.timezone, view)
        return true
    }
    private fun request(block: suspend (Long, RosterViewState) -> Unit) {
        val before = mutable.value ?: return
        val ticket = ++generation; job?.cancel()
        mutable.value = before.copy(loading = true, error = null)
        job = scope.launch {
            try { block(ticket, before) }
            catch (e: CancellationException) { throw e }
            catch (e: Exception) {
                if (valid(ticket, before.identity)) {
                    if (e is ApiException && e.status == 401) { clear(); unauthorized() }
                    else {
                        val current = mutable.value!!
                        val clean = if (e is ApiException && e.status in listOf(403,404)) current.copy(day = null, source = null, history = Page(), snapshot = null, calculation = null, unavailable = true) else current
                        // Unknown machine codes are not user-facing text.
                        mutable.value = clean.copy(error = if (e is ApiException && e.reasonCode == null) e.message?.take(ApiException.MESSAGE_LIMIT) else "request_failed")
                        if (e is ApiException && e.status in listOf(403,404)) accessDenied()
                    }
                }
            } finally {
                if (valid(ticket, before.identity)) mutable.value = mutable.value!!.copy(loading = false)
                else if (generation == ticket && mutable.value?.identity == before.identity && identity() != before.identity) { clear(); accessDenied() }
            }
        }
    }
    fun openDay(person: String, date: String) { if (begin(person, date, RosterView.DAY)) readDay() }
    private fun readDay() {
        mutable.value = mutable.value?.copy(day = null, source = null, snapshot = null, calculation = null, unavailable = false)
        request { ticket, before ->
            val day = client().rosterDay(before.identity.company, before.personId, before.businessDate)
            require(day.personId == before.personId && day.businessDate == before.businessDate && day.scheduleSource.businessDate == before.businessDate) { "invalid_response" }
            if (valid(ticket, before.identity)) mutable.value = mutable.value!!.copy(day = day)
        }
    }
    fun source(item: RosterSelectedSource) {
        val before = mutable.value ?: return
        if (before.day?.scheduleSource?.status == "outside_scope") return
        val allowed = before.day?.candidates.orEmpty() + listOfNotNull(before.day?.scheduleSource?.selected)
        if (!item.mayOpen || allowed.none { it.id == item.id && it.recordType == item.recordType && it.mayOpen }) return
        mutable.value = before.copy(view = RosterView.SOURCE, returnTo = RosterView.DAY, recordId = item.id, recordType = item.recordType, source = null)
        readSource()
    }
    private fun readSource() {
        mutable.value = mutable.value?.copy(source = null, unavailable = false)
        request { ticket, before ->
            val value = client().rosterSource(before.identity.company, before.personId, before.businessDate, requireNotNull(before.recordType), requireNotNull(before.recordId))
            require(value.personId == before.personId && value.businessDate == before.businessDate && value.source.id == before.recordId && value.source.recordType == before.recordType) { "invalid_response" }
            if (valid(ticket, before.identity)) mutable.value = mutable.value!!.copy(source = value)
        }
    }
    fun history(page: Int = 1) {
        val before = mutable.value ?: return
        // Historical scope may remain valid even when the new current overnight rule is denied.
        // The history service checks each saved record's own scope independently.
        mutable.value = before.copy(view = RosterView.HISTORY, returnTo = if (before.day != null) RosterView.DAY else null, history = Page(page = page), snapshot = null, calculation = null, unavailable = false)
        request { ticket, state ->
            var result = client().rosterHistory(state.identity.company, state.personId, state.businessDate, page)
            val last = maxOf(1, (result.total + result.pageSize - 1) / result.pageSize.coerceAtLeast(1))
            if (page > last) result = client().rosterHistory(state.identity.company, state.personId, state.businessDate, last)
            require(result.items.all { it.personId == state.personId && it.businessDate == state.businessDate }) { "invalid_response" }
            if (valid(ticket, state.identity)) mutable.value = mutable.value!!.copy(history = result)
        }
    }
    fun openHistory(person: String, date: String) { if (begin(person, date, RosterView.HISTORY)) history() }
    fun openHistory(item: RosterHistoryEntry) {
        val before = mutable.value ?: return
        if (!item.canOpenRecord || before.history.items.none { it == item } || item.personId != before.personId || item.businessDate != before.businessDate) return
        when (item.type) {
            "schedule_snapshot" -> selectRecord(item.id, RosterView.SNAPSHOT, RosterView.HISTORY)
            "attendance_calculation" -> selectRecord(item.id, RosterView.CALCULATION, RosterView.HISTORY)
        }
    }
    fun latestSnapshot() { val s = mutable.value ?: return; s.day?.takeIf { it.canReadHistory && it.scheduleSource.status != "outside_scope" }?.latestSnapshotId?.let { selectRecord(it, RosterView.SNAPSHOT, RosterView.DAY) } }
    fun latestCalculation() { val s = mutable.value ?: return; s.day?.takeIf { it.canReadHistory && it.scheduleSource.status != "outside_scope" }?.latestCalculationId?.let { selectRecord(it, RosterView.CALCULATION, RosterView.DAY) } }
    fun openSnapshot(person: String, date: String, id: String) { if (begin(person, date, RosterView.SNAPSHOT)) selectRecord(id, RosterView.SNAPSHOT, null) }
    fun openCalculation(person: String, date: String, id: String) { if (begin(person, date, RosterView.CALCULATION)) selectRecord(id, RosterView.CALCULATION, null) }
    private fun selectRecord(id: String, view: RosterView, returnTo: RosterView?) {
        mutable.value = mutable.value?.copy(view = view, returnTo = returnTo, recordId = id, snapshot = null, calculation = null, unavailable = false)
        readRecord()
    }
    private fun readRecord() {
        mutable.value = mutable.value?.copy(snapshot = null, calculation = null, unavailable = false)
        request { ticket, before ->
            val id = requireNotNull(before.recordId)
            if (before.view == RosterView.SNAPSHOT) {
                val result = client().scheduleSnapshot(before.identity.company, before.personId, id) ?: throw ApiException("record_unavailable",404)
                require(result.businessDate == before.businessDate && result.status == "preview" && result.preview.personId == before.personId && result.preview.businessDate == before.businessDate && result.preview.source.kind == "manual_simulation") { "invalid_response" }
                if (valid(ticket, before.identity)) mutable.value = mutable.value!!.copy(snapshot = result)
            } else {
                val result = client().attendanceSavedCalculation(before.identity.company, before.personId, before.businessDate, id)
                if (valid(ticket, before.identity)) mutable.value = mutable.value!!.copy(calculation = result)
            }
        }
    }
    fun refresh() { val s = mutable.value ?: return; when(s.view) { RosterView.DAY -> readDay(); RosterView.SOURCE -> readSource(); RosterView.HISTORY -> history(s.history.page); else -> readRecord() } }
    fun back() {
        val s = mutable.value ?: return
        generation++; job?.cancel()
        when(s.returnTo) {
            RosterView.HISTORY -> mutable.value = s.copy(view = RosterView.HISTORY, returnTo = if(s.day != null) RosterView.DAY else null, snapshot = null, calculation = null, recordId = null, loading = false, error = null)
            RosterView.DAY -> mutable.value = s.copy(view = RosterView.DAY, returnTo = null, source = null, snapshot = null, calculation = null, recordId = null, loading = false, error = null)
            else -> clear()
        }
    }
}
