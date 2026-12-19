package com.workpasshub.android.ui.holiday

import com.workpasshub.android.data.*
import com.workpasshub.android.data.holiday.*
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import java.time.YearMonth

data class HolidayIdentity(val server: String, val userId: String, val companyId: String, val membership: Membership?, val permissions: List<String>)
enum class HolidayView { CURRENT, HISTORY, DETAIL }
data class HolidayState(
    val identity: HolidayIdentity, val companyName: String, val month: String,
    val view: HolidayView = HolidayView.CURRENT, val configuration: HolidayConfiguration? = null,
    val days: List<PersonalCalendarDay> = emptyList(), val history: Page<HolidaySummary> = Page(), val status: String = "",
    val detailId: String? = null, val detail: HolidayDetail? = null, val directDetail: Boolean = false, val returnToCurrent: Boolean = false,
    val loading: Boolean = false, val error: String? = null, val unsupported: Boolean = false,
)

/** The native page is personal and read-only, even for a management account. */
class HolidayController(
    private val scope: CoroutineScope, private val client: () -> WorkPassApi, private val bootstrap: () -> Bootstrap?,
    private val unauthorized: () -> Unit, private val accessDenied: () -> Unit = {},
) {
    private val mutable = MutableStateFlow<HolidayState?>(null)
    val state = mutable.asStateFlow()
    private var generation = 0L
    private var job: Job? = null
    private fun identity() = bootstrap()?.let { b -> b.company?.let { HolidayIdentity(client().server.toString(), b.user.id, it.id, b.membership, b.permissions.sorted()) } }
    private fun valid(ticket: Long, identity: HolidayIdentity) = generation == ticket && mutable.value?.identity == identity && identity() == identity
    fun clear() { generation++; job?.cancel(); job = null; mutable.value = null }
    fun dismissError() { mutable.value = mutable.value?.copy(error = null) }
    private fun empty(s: HolidayState) = s.copy(configuration = null, days = emptyList(), history = Page(page = s.history.page), detail = null)
    private fun initialize(month: String): HolidayState? {
        val b = bootstrap() ?: return null; val id = identity() ?: return null
        if (runCatching { YearMonth.parse(month).year in 2000..2199 }.getOrDefault(false).not()) return null
        clear(); val s = HolidayState(id, b.company!!.name, month); mutable.value = s; return s
    }
    private fun request(block: suspend (Long, HolidayIdentity, WorkPassApi) -> Unit) {
        val s = mutable.value ?: return; val api = client(); val ticket = ++generation; job?.cancel()
        mutable.value = s.copy(loading = true, error = null, unsupported = false)
        job = scope.launch {
            try { block(ticket, s.identity, api) }
            catch (e: CancellationException) { throw e }
            catch (e: Exception) {
                if (valid(ticket, s.identity)) {
                    if (e is ApiException && e.status == 401) { clear(); unauthorized() }
                    else {
                        val denied = e is ApiException && e.status in listOf(403, 404)
                        val unsupported = e is ApiException && e.message == "holiday_unsupported"
                        mutable.value = empty(mutable.value!!).copy(unsupported = unsupported, error = when {
                            unsupported -> "unsupported"; denied -> "unavailable"; e is java.io.IOException -> "network_error"
                            e.message == "invalid_response" -> "invalid_response"; else -> "request_failed"
                        })
                        if (denied && !unsupported) accessDenied()
                    }
                }
            } finally {
                if (valid(ticket, s.identity)) mutable.value = mutable.value!!.copy(loading = false)
                else if (generation == ticket && mutable.value?.identity == s.identity) { clear(); accessDenied() }
            }
        }
    }
    private suspend fun config(ticket: Long, id: HolidayIdentity, api: WorkPassApi): HolidayConfiguration? {
        val c = try { api.holidayConfiguration(id.companyId) } catch (e: ApiException) { if (e.status == 404) throw ApiException("holiday_unsupported", 404); throw e }
        require(c.companyId == id.companyId && c.personId == id.membership?.personId && c.limits.maxPageSize in 1..50 && c.limits.maxRangeDays in 1..31) { "invalid_response" }
        if (!valid(ticket, id)) return null
        mutable.value = mutable.value!!.copy(configuration = c)
        return c
    }
    fun open(month: String = singaporeMonth()) { initialize(month) ?: return; current() }
    fun month(month: String) {
        val s = mutable.value ?: return
        if (!runCatching { YearMonth.parse(month).year in 2000..2199 }.getOrDefault(false)) { mutable.value = s.copy(error = "invalid_month"); return }
        mutable.value = empty(s).copy(month = month, detailId = null)
        if (s.view == HolidayView.HISTORY) history() else current()
    }
    fun current() {
        val s = mutable.value ?: return; val m = YearMonth.parse(s.month)
        mutable.value = empty(s).copy(view = HolidayView.CURRENT, detailId = null, directDetail = false)
        request { ticket, id, api ->
            val c = config(ticket, id, api) ?: return@request
            if (!c.canReadOwn || c.personId == null) return@request
            val days = api.holidayDays(id.companyId, m.atDay(1).toString(), m.atEndOfMonth().toString())
            require(days.size == m.lengthOfMonth() && days.map { it.date }.toSet() == (1..m.lengthOfMonth()).map { m.atDay(it).toString() }.toSet()) { "invalid_response" }
            days.forEach { it.validate() }
            if (valid(ticket, id)) mutable.value = mutable.value!!.copy(days = days.sortedBy { it.date })
        }
    }
    fun history(page: Int = 1, status: String = mutable.value?.status ?: "") {
        val s = mutable.value ?: return; if (page < 1 || status !in listOf("", "confirmed", "superseded", "cancelled")) return
        val m = YearMonth.parse(s.month)
        mutable.value = empty(s).copy(view = HolidayView.HISTORY, status = status, history = Page(page = page), detailId = null, directDetail = false)
        request { ticket, id, api ->
            val c = config(ticket, id, api) ?: return@request
            if (!c.canReadOwn || c.personId == null) return@request
            suspend fun read(n: Int): Page<HolidaySummary> {
                val result = api.holidayObservances(id.companyId, m.atDay(1).toString(), m.atEndOfMonth().toString(), status, n)
                require(result.page == n && result.pageSize in 1..50 && result.total >= 0 && result.items.size <= result.pageSize) { "invalid_response" }
                result.items.forEach { it.validate(c.personId) }
                return result
            }
            var result = read(page); val last = maxOf(1, (result.total + result.pageSize - 1) / result.pageSize)
            if (page > last) result = read(last)
            if (valid(ticket, id)) mutable.value = mutable.value!!.copy(history = result)
        }
    }
    fun openDetail(row: HolidaySummary) {
        val s = mutable.value ?: return
        if (!row.canOpenRecord || s.history.items.none { it == row }) return
        mutable.value = s.copy(detailId = row.id, directDetail = false, returnToCurrent = false); detail()
    }
    fun openSource(source: HolidaySource, person: String?) {
        val own = identity()?.membership?.personId ?: return
        if (person != own || !source.canOpenRecord || source.kind != "personal_observance" || source.observanceId.isNullOrBlank()) return
        if (runCatching { source.validate() }.isFailure) { mutable.value = mutable.value?.copy(error = "invalid_response"); return }
        val existing = mutable.value
        if (existing == null) initialize(source.observedOn.take(7)) ?: return
        mutable.value = mutable.value!!.copy(detailId = source.observanceId, directDetail = existing == null, returnToCurrent = existing?.view == HolidayView.CURRENT); detail()
    }
    private fun detail() {
        val s = mutable.value ?: return; val detailId = s.detailId ?: return
        mutable.value = empty(s).copy(view = HolidayView.DETAIL)
        request { ticket, id, api ->
            val c = config(ticket, id, api) ?: return@request
            if (!c.canReadOwn || c.personId == null) throw ApiException("unavailable", 403)
            val row = api.holidayObservance(id.companyId, detailId); row.validate(c.personId, detailId)
            if (valid(ticket, id)) mutable.value = mutable.value!!.copy(detail = row)
        }
    }
    fun refresh() { when (mutable.value?.view) { HolidayView.CURRENT -> current(); HolidayView.HISTORY -> history(mutable.value!!.history.page); HolidayView.DETAIL -> detail(); null -> {} } }
    fun back() { val s = mutable.value ?: return; if (s.view == HolidayView.DETAIL && !s.directDetail) { if (s.returnToCurrent) current() else history(s.history.page) } else clear() }
}
