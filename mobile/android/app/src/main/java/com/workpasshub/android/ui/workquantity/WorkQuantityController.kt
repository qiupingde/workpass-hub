package com.workpasshub.android.ui.workquantity

import com.workpasshub.android.data.*
import com.workpasshub.android.data.workquantity.*
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import kotlinx.serialization.json.JsonObject

data class QuantityIdentity(val server: String, val user: String, val company: String, val membership: Membership?, val permissions: List<String>)
enum class QuantityView { LIST, STATEMENT, SOURCES, TIMESHEET, CALCULATION }
data class WorkQuantityState(
    val identity: QuantityIdentity, val companyName: String, val view: QuantityView = QuantityView.LIST,
    val configuration: QuantityConfiguration? = null, val scope: String = "mine", val status: String = "",
    val records: Page<QuantitySummary> = Page(), val statementId: String? = null, val statement: QuantityStatement? = null,
    val sources: Page<QuantitySourceReference> = Page(), val source: QuantitySourceReference? = null,
    val timesheet: Timesheet? = null, val calculation: JsonObject? = null,
    val loading: Boolean = false, val error: String? = null, val unavailable: Boolean = false, val unsupported: Boolean = false,
)

/** Current authorization and immutable saved results are distinct; nothing here confirms or pays a quantity. */
class WorkQuantityController(
    private val coroutineScope: CoroutineScope, private val client: () -> WorkPassApi, private val bootstrap: () -> Bootstrap?,
    private val unauthorized: () -> Unit, private val accessDenied: () -> Unit = {},
) {
    private val mutable = MutableStateFlow<WorkQuantityState?>(null)
    val state = mutable.asStateFlow()
    private var generation = 0L
    private var job: Job? = null
    private fun identity() = bootstrap()?.let { b -> b.company?.let { QuantityIdentity(client().server.toString(), b.user.id, it.id, b.membership, b.permissions.sorted()) } }
    private fun valid(ticket: Long, id: QuantityIdentity) = generation == ticket && mutable.value?.identity == id && identity() == id
    fun clear() { generation++; job?.cancel(); job = null; mutable.value = null }
    fun dismissError() { mutable.value = mutable.value?.copy(error = null) }
    private fun empty(s: WorkQuantityState) = s.copy(configuration = null, records = Page(), statement = null, sources = Page(), source = null, timesheet = null, calculation = null)
    private fun request(configurationProbe: Boolean = false, block: suspend (Long, QuantityIdentity) -> Unit) {
        val before = mutable.value ?: return
        val ticket = ++generation; job?.cancel(); mutable.value = before.copy(loading = true, error = null)
        job = coroutineScope.launch {
            try { block(ticket, before.identity) }
            catch (e: CancellationException) { throw e }
            catch (e: Exception) {
                if (valid(ticket, before.identity)) {
                    if (e is ApiException && e.status == 401) { clear(); unauthorized() }
                    else {
                        val denied = e is ApiException && e.status in listOf(403, 404)
                        val unknownEndpoint = configurationProbe && mutable.value?.configuration == null && e is ApiException && e.status == 404
                        val current = mutable.value!!
                        mutable.value = (if (denied) empty(current) else current).copy(
                            unavailable = denied && !unknownEndpoint, unsupported = unknownEndpoint,
                            error = when { unknownEndpoint -> "unsupported"; denied -> "unavailable"; e is ApiException && e.message == "invalid_response" -> "invalid_response"; e is java.io.IOException -> "network_error"; else -> "request_failed" },
                        )
                        if (denied && !unknownEndpoint) accessDenied()
                    }
                }
            } finally {
                if (valid(ticket, before.identity)) mutable.value = mutable.value!!.copy(loading = false)
                else if (generation == ticket && mutable.value?.identity == before.identity) { clear(); accessDenied() }
            }
        }
    }
    fun open() {
        val b = bootstrap() ?: return; val id = identity() ?: return
        clear(); mutable.value = WorkQuantityState(id, b.company!!.name)
        loadList(1, null, "")
    }
    fun list(page: Int = 1, scope: String = mutable.value?.scope ?: "mine", status: String = mutable.value?.status.orEmpty()) {
        if (scope !in listOf("mine", "team") || status !in listOf("", "confirmed", "cancelled", "superseded") || page < 1) return
        loadList(page, scope, status)
    }
    private fun loadList(page: Int, requestedScope: String?, status: String) {
        val s = mutable.value ?: return
        mutable.value = empty(s).copy(view = QuantityView.LIST, records = Page(page = page), statementId = null, status = status, unavailable = false, unsupported = false)
        request(configurationProbe = true) { ticket, id ->
            val config = client().quantityConfiguration(id.company)
            if (!valid(ticket, id)) return@request
            require(config.limits.maxPageSize > 0 && config.personId == id.membership?.personId) { "invalid_response" }
            val scope = requestedScope ?: if (config.personId != null) "mine" else "team"
            if (scope == "team" && !config.canReadTeam) throw ApiException("unavailable", 403)
            // The API applies confirmedOnly before COUNT/pagination for every role, including management.
            val selectedStatus = status
            mutable.value = mutable.value!!.copy(configuration = config, scope = scope, status = selectedStatus)
            if (scope == "mine" && config.personId == null) return@request
            var rows = client().quantityStatements(id.company, scope, selectedStatus, page)
            validatePage(rows)
            val last = maxOf(1, (rows.total + rows.pageSize - 1) / rows.pageSize)
            if (page > last) { rows = client().quantityStatements(id.company, scope, selectedStatus, last); validatePage(rows) }
            require(rows.items.all { it.id.isNotBlank() && it.version > 0 && it.sourceCurrent == null && it.confirmedAt != null && it.status != "draft" && (scope != "mine" || it.personId == config.personId) }) { "invalid_response" }
            if (valid(ticket, id)) mutable.value = mutable.value!!.copy(records = rows)
        }
    }
    private fun <T> validatePage(page: Page<T>) { require(page.page > 0 && page.pageSize in 1..50 && page.total >= 0 && page.items.size <= page.pageSize) { "invalid_response" } }
    fun openSummary(row: QuantitySummary) {
        val s = mutable.value ?: return
        if (!row.canOpen || s.records.items.none { it == row }) return
        readStatement(row.id, row.personId)
    }
    fun related(id: String) {
        val s = mutable.value ?: return; val current = s.statement ?: return
        if (id !in listOfNotNull(current.replacesId, current.replacedById)) return
        readStatement(id, current.personId)
    }
    private fun readStatement(id: String, person: String? = mutable.value?.statement?.personId) {
        val s = mutable.value ?: return
        mutable.value = s.copy(view = QuantityView.STATEMENT, statementId = id, statement = null, sources = Page(), source = null, timesheet = null, calculation = null, unavailable = false)
        request { ticket, context ->
            val value = client().quantityStatement(context.company, id); value.validate(id, person)
            require(value.canOpen && value.confirmedAt != null && value.status != "draft") { "invalid_response" }
            val ownPerson = mutable.value?.configuration?.personId
            require(mutable.value?.scope != "mine" || ownPerson == value.personId) { "invalid_response" }
            if (valid(ticket, context)) mutable.value = mutable.value!!.copy(statement = value)
        }
    }
    fun sources(page: Int = 1) {
        val s = mutable.value ?: return; val statement = s.statement ?: return
        if (!statement.canReadCompleteSources || page < 1) return
        mutable.value = s.copy(view = QuantityView.SOURCES, sources = Page(page = page), source = null, timesheet = null, calculation = null, unavailable = false)
        request { ticket, id ->
            var result = client().quantitySources(id.company, statement.id, page); validatePage(result)
            val last = maxOf(1, (result.total + result.pageSize - 1) / result.pageSize)
            if (page > last) { result = client().quantitySources(id.company, statement.id, last); validatePage(result) }
            if (valid(ticket, id)) mutable.value = mutable.value!!.copy(sources = result)
        }
    }
    fun openSource(source: QuantitySourceReference) {
        val s = mutable.value ?: return
        if (!source.mayOpen || s.sources.items.none { it == source } || s.statement == null) return
        mutable.value = s.copy(view = if (source.type == "timesheet") QuantityView.TIMESHEET else QuantityView.CALCULATION, source = source, timesheet = null, calculation = null, unavailable = false)
        readSource()
    }
    private fun readSource() {
        val s = mutable.value ?: return; val source = s.source ?: return; val statement = s.statement ?: return
        mutable.value = s.copy(timesheet = null, calculation = null)
        request { ticket, id ->
            if (source.type == "timesheet") {
                val result = client().conflictTimesheet(id.company, source.id) ?: throw ApiException("unavailable", 404)
                require(result.personId == statement.personId && result.date == source.date) { "invalid_response" }
                if (valid(ticket, id)) mutable.value = mutable.value!!.copy(timesheet = result)
            } else {
                val result = client().attendanceSavedCalculation(id.company, statement.personId, source.date, source.id)
                if (valid(ticket, id)) mutable.value = mutable.value!!.copy(calculation = result)
            }
        }
    }
    fun refresh() {
        val s = mutable.value ?: return
        when (s.view) {
            QuantityView.LIST -> loadList(s.records.page, s.scope, s.status)
            QuantityView.STATEMENT -> s.statementId?.let { readStatement(it) }
            QuantityView.SOURCES -> sources(s.sources.page)
            else -> readSource()
        }
    }
    fun back() {
        val s = mutable.value ?: return
        generation++; job?.cancel()
        when (s.view) {
            QuantityView.LIST -> clear()
            QuantityView.STATEMENT -> list(s.records.page, s.scope, s.status)
            QuantityView.SOURCES -> s.statementId?.let { readStatement(it) } ?: clear()
            else -> if (s.statement != null) sources(s.sources.page) else clear()
        }
    }
}
