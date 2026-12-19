package com.workpasshub.android.ui

import com.workpasshub.android.data.*
import kotlinx.coroutines.Job
import java.time.YearMonth
import java.time.ZoneId

enum class ScheduleScope { MINE, TEAM }
data class ScheduleViewState(
    val companyId: String, val month: String = singaporeMonth(), val scope: ScheduleScope = ScheduleScope.MINE,
    val configuration: ScheduleConfiguration? = null, val people: Page<SchedulePerson> = Page(),
    val search: String = "", val personId: String? = null, val monthData: ScheduleMonth? = null,
    val selectedDate: String = "$month-01", val draft: ScheduleDraft? = null, val preview: SchedulePreview? = null,
    val unavailable: Boolean = false,
) { val selectedDay: ScheduleMonthDay? get() = monthData?.days?.find { it.businessDate == selectedDate } }

/** A preview is scoped to one company, person, business date and exact user-supplied simulation. */
class ScheduleController(
    private val client: () -> WorkPassApi, private val company: () -> String,
    private val run: (suspend () -> Unit) -> Job, private val publish: (ScheduleViewState?) -> Unit,
) {
    private var current: ScheduleViewState? = null
    private var generation = 0L
    private var job: Job? = null
    private fun set(value: ScheduleViewState?) { current = value; publish(value) }
    fun clear() { generation++; job?.cancel(); job = null; set(null) }
    fun open() { clear(); set(ScheduleViewState(company())); refresh(initial = true) }
    private fun valid(ticket: Long, id: String) = generation == ticket && current?.companyId == id && company() == id
    private fun request(block: suspend (Long, String) -> Unit) {
        val state = current ?: return
        val ticket = ++generation; job?.cancel()
        job = run {
            try { block(ticket, state.companyId) }
            catch (error: ApiException) {
                if (error.status in listOf(403, 404) && valid(ticket, state.companyId)) {
                    set(current!!.copy(configuration = null, people = Page(), monthData = null, personId = null, draft = null, preview = null, unavailable = true))
                }
                throw error
            }
        }
    }
    fun refresh(initial: Boolean = false) {
        val before = current ?: return
        set(before.copy(configuration = null, people = Page(), monthData = null, draft = null, preview = null, unavailable = false))
        request { ticket, id ->
            val config = client().scheduleConfiguration(id)
            if (!valid(ticket, id)) return@request
            val zone = runCatching { ZoneId.of(config.timezone) }.getOrElse { throw ApiException("invalid_response") }
            val month = if (initial) YearMonth.now(zone).toString() else before.month
            val scope = if (before.scope == ScheduleScope.TEAM && config.canReadTeam || config.personId == null && config.canReadTeam) ScheduleScope.TEAM else ScheduleScope.MINE
            val person = if (scope == ScheduleScope.MINE) config.personId else before.personId.takeIf { before.scope == ScheduleScope.TEAM }
            set(current!!.copy(configuration = config, month = month, scope = scope, personId = person, selectedDate = before.selectedDate.takeIf { it.startsWith("$month-") } ?: "$month-01"))
            if (scope == ScheduleScope.TEAM) {
                val people = client().schedulePeople(id, month, before.search)
                if (!valid(ticket, id)) return@request
                set(current!!.copy(people = people))
            }
            if (person != null) readMonth(ticket, id, person, month)
        }
    }
    private suspend fun readMonth(ticket: Long, id: String, person: String, month: String) {
        val result = client().scheduleMonth(id, person, month)
        if (result.personId != person || result.month != month) throw ApiException("invalid_response")
        if (valid(ticket, id)) set(current!!.copy(monthData = result))
    }
    fun selectMonth(month: String) {
        val state = current ?: return
        val year = runCatching { YearMonth.parse(month) }.getOrNull()?.year ?: return
        if (year !in 2000..2199) return
        set(state.copy(month = month, selectedDate = "$month-01", personId = if (state.scope == ScheduleScope.MINE) state.configuration?.personId else null))
        refresh()
    }
    fun selectScope(scope: ScheduleScope) {
        val state = current ?: return
        if (scope == ScheduleScope.TEAM && state.configuration?.canReadTeam != true || scope == ScheduleScope.MINE && state.configuration?.personId == null) return
        set(state.copy(scope = scope, personId = null, search = "")); refresh()
    }
    fun searchPeople(search: String, more: Boolean = false) {
        val before = current ?: return
        if (before.configuration?.canReadTeam != true || before.scope != ScheduleScope.TEAM) return
        val page = if (more) before.people.page + 1 else 1
        if (more && before.people.items.size >= before.people.total) return
        set(before.copy(search = search, people = if (more) before.people else Page(), preview = null))
        request { ticket, id ->
            val result = client().schedulePeople(id, before.month, search, page)
            if (valid(ticket, id)) set(current!!.copy(people = result.copy(items = if (more) (before.people.items + result.items).distinctBy { it.id } else result.items)))
        }
    }
    fun selectPerson(personId: String) {
        val state = current ?: return
        if (state.scope != ScheduleScope.TEAM || state.configuration?.canReadTeam != true || state.people.items.none { it.id == personId }) return
        set(state.copy(personId = personId, monthData = null, draft = null, preview = null))
        request { ticket, id -> readMonth(ticket, id, personId, state.month) }
    }
    fun selectDate(date: String) {
        val state = current ?: return
        if (state.monthData?.days?.none { it.businessDate == date } != false) return
        generation++; job?.cancel(); set(state.copy(selectedDate = date, draft = null, preview = null))
    }
    fun openSimulation() {
        val state = current ?: return
        if (state.selectedDay?.status != "scheduled" || state.personId == null) return
        set(state.copy(draft = ScheduleDraft(state.personId, state.selectedDate), preview = null))
    }
    fun updateDraft(draft: ScheduleDraft) {
        val state = current ?: return
        if (draft.personId != state.personId || draft.businessDate != state.selectedDate) return
        generation++; job?.cancel(); set(state.copy(draft = draft, preview = null))
    }
    fun closeSimulation() { val state = current ?: return; generation++; job?.cancel(); set(state.copy(draft = null, preview = null)) }
    fun calculate() {
        val state = current ?: return
        val draft = state.draft ?: return
        set(state.copy(preview = null))
        request { ticket, id ->
            draft.validationError(minOf(16, state.configuration?.limits?.maxObservedIntervals ?: 16))?.let { throw IllegalArgumentException(it) }
            val result = client().schedulePreview(id, draft)
            if (result.personId != draft.personId || result.businessDate != draft.businessDate || result.source.kind != "manual_simulation" || result.measurementBasis != "local_clock_minutes") throw ApiException("invalid_response")
            if (valid(ticket, id) && current?.draft == draft) set(current!!.copy(preview = result))
        }
    }
}
