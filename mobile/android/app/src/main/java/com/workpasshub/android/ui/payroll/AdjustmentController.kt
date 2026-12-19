package com.workpasshub.android.ui.payroll

import com.workpasshub.android.data.*
import com.workpasshub.android.data.payroll.*
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import java.time.YearMonth
import java.util.UUID

enum class AdjustmentView { LIST, DETAIL, ORIGINAL }
enum class AdjustmentTab(val query: String) { SUMMARY(""), LINES("lines"), SOURCES("sources"), PUBLICATIONS("publications"), CASH_RETURNS("cashReturns") }
data class AdjustmentState(
    val identity: PayrollSessionIdentity, val month: String, val scope: String = "mine", val status: String = "",
    val view: AdjustmentView = AdjustmentView.LIST, val tab: AdjustmentTab = AdjustmentTab.SUMMARY,
    val configuration: AdjustmentConfiguration? = null, val records: PayrollPage<AdjustmentSummary>? = null,
    val listPage: Int = 1, val caseId: String? = null, val detail: AdjustmentDetail? = null, val sectionPage: Int = 1,
    val lines: PayrollPage<AdjustmentLine>? = null, val sources: PayrollPage<PayrollSource>? = null,
    val publications: PayrollPage<AdjustmentPublication>? = null, val cashReturns: PayrollPage<AdjustmentCashReturn>? = null,
    val pending: PendingAdjustmentAcknowledgement? = null, val receiptMissing: Boolean = false,
    val loading: Boolean = false, val error: String? = null, val message: String? = null,
)

/** Separate new-case journal preserves every old payroll acknowledgement unchanged. */
class AdjustmentController(
    private val coroutineScope: CoroutineScope, private val client: () -> WorkPassApi,
    private val bootstrap: () -> Bootstrap?, private val journal: AdjustmentJournal,
    private val unauthorized: () -> Unit,
    private val openOriginalPayroll: suspend (String, String, String) -> Unit,
    private val configurationRead: suspend (WorkPassApi, String) -> AdjustmentConfiguration = { api, company -> api.adjustmentsConfiguration(company) },
    private val summariesRead: suspend (WorkPassApi, String, String, String, String, Int) -> PayrollPage<AdjustmentSummary> = { api, company, scope, month, status, page -> api.adjustmentsList(company, scope, month, status, page) },
) {
    private val mutable = MutableStateFlow<AdjustmentState?>(null)
    val state = mutable.asStateFlow()
    private var generation = 0L
    private var job: Job? = null
    private fun identity() = bootstrap()?.let { PayrollSessionIdentity.from(client().server.toString(), it) }
    private fun valid(ticket: Long, id: PayrollSessionIdentity) = generation == ticket && mutable.value?.identity == id && identity() == id
    fun clear() { generation++; job?.cancel(); job = null; mutable.value = null }
    private fun empty(s: AdjustmentState) = s.copy(records = null, detail = null, lines = null, sources = null, publications = null, cashReturns = null)
    private fun request(block: suspend (Long, PayrollSessionIdentity, WorkPassApi) -> Unit): Job? {
        val before = mutable.value ?: return null
        if (identity() != before.identity) { clear(); return null }
        val ticket = ++generation; job?.cancel(); val api = client()
        mutable.value = empty(before).copy(loading = true, error = null)
        return coroutineScope.launch {
            try { block(ticket, before.identity, api) }
            catch (e: CancellationException) { throw e }
            catch (e: Exception) {
                if (valid(ticket, before.identity)) {
                    if (e is ApiException && e.status == 401) { clear(); unauthorized() }
                    else {
                        val denied = e is ApiException && e.status in setOf(403, 404)
                        val s = empty(mutable.value!!)
                        mutable.value = s.copy(configuration = if (denied) null else s.configuration, pending = if (denied) null else s.pending,
                            error = when {
                                denied -> "payroll_unavailable"
                                e.message in setOf("payroll_unknown_outcome", "payroll_recovery_unreadable", "payroll_request_changed") -> e.message
                                e is kotlinx.serialization.SerializationException || e is IllegalArgumentException -> "invalid_response"
                                e is ApiException && e.status == 409 -> "payroll_changed"
                                e is java.io.IOException -> "network_error"
                                else -> "request_failed"
                            })
                    }
                }
            } finally {
                if (valid(ticket, before.identity)) mutable.value = mutable.value!!.copy(loading = false)
                else if (generation == ticket && mutable.value?.identity == before.identity) clear()
            }
        }.also { job = it }
    }
    private suspend fun config(ticket: Long, id: PayrollSessionIdentity, api: WorkPassApi): AdjustmentConfiguration? {
        val value = configurationRead(api, id.companyId); value.validate()
        if (!valid(ticket, id)) return null
        mutable.value = mutable.value!!.copy(configuration = value, pending = journal.read(id))
        return value
    }
    private fun allow(config: AdjustmentConfiguration, scope: String) {
        require((scope == "mine" && config.canReadMine) || (scope == "management" && config.canReadManagement)) { "invalid_response" }
    }
    private suspend fun <T> page(number: Int, read: suspend (Int) -> PayrollPage<T>): PayrollPage<T> {
        var value = read(number); value.validate(number)
        val last = maxOf(1, (value.total + value.pageSize - 1) / value.pageSize)
        if (number > last) { value = read(last); value.validate(last) }
        return value
    }
    fun open(month: String): Job? {
        clear(); val id = identity() ?: return null
        mutable.value = AdjustmentState(id, month)
        if (runCatching { YearMonth.parse(month) }.isFailure) { mutable.value = mutable.value!!.copy(error = "invalid_date"); return null }
        return list(initial = true)
    }
    fun changeMonth(month: String): Job? {
        val s = mutable.value ?: return null
        if (s.loading || runCatching { YearMonth.parse(month) }.isFailure) return null
        mutable.value = empty(s).copy(month = month, message = null)
        return list()
    }
    fun list(page: Int = 1, scope: String? = null, status: String? = null, initial: Boolean = false): Job? {
        val s = mutable.value ?: return null
        if (page < 1 || (scope != null && scope !in setOf("mine", "management")) || (status != null && status !in setOf("", "draft", "approved", "cancelled"))) return null
        mutable.value = empty(s).copy(view = AdjustmentView.LIST, scope = scope ?: s.scope, status = status ?: s.status, listPage = page, caseId = null, message = null)
        return request { ticket, id, api ->
            val c = config(ticket, id, api) ?: return@request; val current = mutable.value!!
            val selected = if (initial && c.canReadManagement) "management" else current.scope
            allow(c, selected); if (valid(ticket, id)) mutable.value = current.copy(scope = selected)
            val values = page(page) { summariesRead(api, id.companyId, selected, current.month, current.status, it) }
            require(values.items.map { it.id }.distinct().size == values.items.size) { "invalid_response" }
            values.items.forEach { it.validate(id.personId, selected); require(it.postingMonth == current.month) { "invalid_response" } }
            if (valid(ticket, id)) mutable.value = mutable.value!!.copy(records = values, listPage = values.page)
        }
    }
    fun openSummary(row: AdjustmentSummary): Job? {
        val s = mutable.value ?: return null
        if (s.loading || s.records?.items?.contains(row) != true) return null
        return detail(row.id)
    }
    fun detail(caseId: String, tab: AdjustmentTab = AdjustmentTab.SUMMARY, page: Int = 1): Job? {
        val s = mutable.value ?: return null
        if (caseId.isBlank() || page < 1 || (tab == AdjustmentTab.CASH_RETURNS && s.scope != "management")) return null
        mutable.value = empty(s).copy(view = AdjustmentView.DETAIL, caseId = caseId, tab = tab, sectionPage = page)
        return request { ticket, id, api ->
            val c = config(ticket, id, api) ?: return@request; val selected = mutable.value!!.scope; allow(c, selected)
            val value = api.adjustmentDetail(id.companyId, selected, caseId); value.validate(caseId, id.personId, selected)
            if (!valid(ticket, id)) return@request
            var updated = mutable.value!!.copy(detail = value)
            when (tab) {
                AdjustmentTab.SUMMARY -> Unit
                AdjustmentTab.LINES -> {
                    val rows = page(page) { api.adjustmentSection<AdjustmentLine>(id.companyId, selected, caseId, tab.query, it, value.calculationId) }
                    require(rows.items.map { it.id }.distinct().size == rows.items.size) { "invalid_response" }; rows.items.forEach { it.validate(selected == "mine") }; updated = updated.copy(lines = rows, sectionPage = rows.page)
                }
                AdjustmentTab.SOURCES -> {
                    val rows = page(page) { api.adjustmentSection<PayrollSource>(id.companyId, selected, caseId, tab.query, it, value.calculationId) }
                    require(rows.items.map { it.reference.key }.distinct().size == rows.items.size) { "invalid_response" }; rows.items.forEach { it.quantity?.validate() }; updated = updated.copy(sources = rows, sectionPage = rows.page)
                }
                AdjustmentTab.PUBLICATIONS -> {
                    val rows = page(page) { api.adjustmentSection<AdjustmentPublication>(id.companyId, selected, caseId, tab.query, it) }
                    require(rows.items.map { it.id }.distinct().size == rows.items.size) { "invalid_response" }; rows.items.forEach { it.validate(selected == "mine") }; updated = updated.copy(publications = rows, sectionPage = rows.page)
                }
                AdjustmentTab.CASH_RETURNS -> {
                    val rows = page(page) { api.adjustmentSection<AdjustmentCashReturn>(id.companyId, selected, caseId, tab.query, it) }
                    require(rows.items.map { it.id }.distinct().size == rows.items.size) { "invalid_response" }; rows.items.forEach { it.validate(false) }; updated = updated.copy(cashReturns = rows, sectionPage = rows.page)
                }
            }
            if (valid(ticket, id)) mutable.value = updated
        }
    }
    fun tab(tab: AdjustmentTab): Job? = mutable.value?.caseId?.let { detail(it, tab) }
    fun sectionPage(page: Int): Job? = mutable.value?.let { s -> s.caseId?.let { detail(it, s.tab, page) } }
    fun openOriginal(): Job? = openLinkedPayroll(false)
    fun openPayable(): Job? = openLinkedPayroll(true)
    private fun openLinkedPayroll(payable: Boolean): Job? {
        val s = mutable.value ?: return null; val d = s.detail ?: return null
        val target = if (payable) d.payablePayroll?.id?.takeIf { s.scope == "management" } else d.originalPayroll?.takeIf { it.canOpenRecord }?.id
        if (s.loading || target == null) return null
        return request { ticket, id, api ->
            val c = config(ticket, id, api) ?: return@request; allow(c, s.scope)
            val current = api.adjustmentDetail(id.companyId, s.scope, d.id); current.validate(d.id, id.personId, s.scope)
            val currentTarget = if (payable) current.payablePayroll?.id?.takeIf { s.scope == "management" } else current.originalPayroll?.takeIf { it.canOpenRecord }?.id
            require(currentTarget == target) { "invalid_response" }
            if (!valid(ticket, id)) return@request
            // The original endpoint independently rechecks current publication/authority.
            mutable.value = empty(mutable.value!!).copy(view = AdjustmentView.ORIGINAL)
            openOriginalPayroll(target, s.scope, s.month)
        }
    }
    fun acknowledge(): Job? {
        val s = mutable.value ?: return null; val d = s.detail ?: return null; val pub = d.publication ?: return null
        if (s.loading || s.pending != null || s.scope != "mine" || d.person.id != s.identity.personId || d.status != "approved" || pub.status != "published" || !pub.canAcknowledge) return null
        return send(PendingAdjustmentAcknowledgement(s.identity, d.id, pub.id, pub.version, pub.contentVersion, UUID.randomUUID().toString(), System.currentTimeMillis()), true)
    }
    private fun send(pending: PendingAdjustmentAcknowledgement, first: Boolean): Job? {
        val s = mutable.value ?: return null; if (s.loading || s.identity != pending.identity) return null
        return request { ticket, id, api ->
            config(ticket, id, api) ?: return@request
            if (first) { require(journal.read(id) == null) { "payroll_unknown_outcome" }; journal.write(pending) }
            else require(journal.read(id) == pending) { "payroll_request_changed" }
            if (!valid(ticket, id)) return@request
            mutable.value = mutable.value!!.copy(pending = pending, receiptMissing = false)
            val result = try { api.adjustmentAcknowledge(id.companyId, pending.payload()) }
            catch (e: ApiException) {
                // The server replays a committed key before any validation, so a refusal of this exact key
                // (first send or retry after a missing receipt) proves nothing was committed under it.
                if (valid(ticket, id) && e.status in definitiveAckRefusals) { journal.clear(pending); mutable.value = mutable.value!!.copy(pending = null) }
                throw e
            }
            result.validateAcknowledgement(pending.caseId)
            if (valid(ticket, id)) complete(pending, ticket, id, api)
        }
    }
    fun recover(): Job? {
        val s = mutable.value ?: return null; val pending = s.pending ?: return null; if (s.loading) return null
        return request { ticket, id, api ->
            require(journal.read(id) == pending) { "payroll_request_changed" }
            val result = try { api.adjustmentReceipt(id.companyId, pending.requestKey) }
            catch (e: ApiException) {
                if (e.status != 404) throw e
                if (valid(ticket, id)) mutable.value = empty(mutable.value!!).copy(configuration = null, pending = pending, receiptMissing = true, error = "payroll_unknown_outcome")
                return@request
            }
            result.validateAcknowledgement(pending.caseId)
            if (valid(ticket, id)) complete(pending, ticket, id, api)
        }
    }
    fun retryOriginal(): Job? { val s = mutable.value ?: return null; return if (s.receiptMissing) s.pending?.let { send(it, false) } else null }
    private suspend fun complete(pending: PendingAdjustmentAcknowledgement, ticket: Long, id: PayrollSessionIdentity, api: WorkPassApi) {
        journal.clear(pending)
        mutable.value = empty(mutable.value!!).copy(pending = null, receiptMissing = false, message = "payroll_ack_committed", view = AdjustmentView.DETAIL, scope = "mine", caseId = pending.caseId, tab = AdjustmentTab.SUMMARY)
        val value = api.adjustmentDetail(id.companyId, "mine", pending.caseId); value.validate(pending.caseId, id.personId, "mine")
        if (valid(ticket, id)) mutable.value = mutable.value!!.copy(detail = value)
    }
    fun refresh(): Job? = mutable.value?.let { s -> if (s.view == AdjustmentView.LIST) list(s.listPage) else s.caseId?.let { detail(it, s.tab, s.sectionPage) } }
    fun back(): Job? = mutable.value?.let { s -> if (s.view == AdjustmentView.ORIGINAL) s.caseId?.let { detail(it) } else list(s.listPage) }
}
