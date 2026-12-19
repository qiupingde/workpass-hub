package com.workpasshub.android.ui.payroll

import com.workpasshub.android.data.*
import com.workpasshub.android.data.payroll.*
import com.workpasshub.android.data.workquantity.*
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import kotlinx.serialization.json.JsonObject
import java.time.YearMonth
import java.util.UUID

enum class PayrollView { LIST, DETAIL, RELATED }
enum class PayrollTab(val query: String) { SUMMARY(""), LINES("lines"), SOURCES("sources"), PROVENANCE("timeProvenances"), SLICES("timeSlices"), ROUNDING("roundingAllocations"), DEFERRED("deferredAllowances"), ALLOCATIONS("allocations"), PAYMENTS("payments"), LEAVE("") }
data class PayrollSettlementState(
    val identity: PayrollSessionIdentity, val month: String, val scope: String = "mine", val status: String = "",
    val view: PayrollView = PayrollView.LIST, val tab: PayrollTab = PayrollTab.SUMMARY,
    val configuration: PayrollConfiguration? = null,
    val records: PayrollPage<PayrollSummary>? = null, val listPage: Int = 1,
    val payrollId: String? = null, val detail: PayrollDetail? = null, val sectionPage: Int = 1,
    val lineId: String? = null, val provenanceId: String? = null,
    val lines: PayrollPage<PayrollLine>? = null, val sources: PayrollPage<PayrollSource>? = null,
    val provenances: PayrollPage<PayrollProvenance>? = null, val slices: PayrollPage<PayrollTimeSlice>? = null,
    val allocations: PayrollPage<PayrollAllocation>? = null, val payments: PayrollPage<PayrollPayment>? = null,
    val historicalAllocations: PayrollPage<HistoricalPayrollAllocation>? = null,
    val roundingAllocations: PayrollPage<PayrollWindowRoundingAllocation>? = null, val deferredAllowances: PayrollPage<PayrollWindowDeferredAllowance>? = null,
    val related: PayrollSourceReference? = null, val time: Timesheet? = null, val leave: LeaveRequest? = null,
    val calculation: JsonObject? = null, val quantity: QuantityStatement? = null,
    val relatedFrom: PayrollTab = PayrollTab.SOURCES,
    val pending: PendingPayrollAcknowledgement? = null, val receiptMissing: Boolean = false,
    val loading: Boolean = false, val error: String? = null, val message: String? = null,
)

/** Read-ack refusals of an exact request key that prove nothing was committed under it. 403 is not one:
 * authority is checked before the server's idempotent replay, so the original may still have committed. */
internal val definitiveAckRefusals = setOf(400, 404, 409, 422)

/** All payroll pages are fetched with the current full identity. No stale financial placeholder
 * is retained during reads, and no failure falls back to a broader legacy/HTML endpoint. */
class PayrollSettlementController(
    private val coroutineScope: CoroutineScope, private val client: () -> WorkPassApi,
    private val bootstrap: () -> Bootstrap?, private val journal: PayrollJournal,
    private val unauthorized: () -> Unit,
    private val configurationRead: suspend (WorkPassApi, String) -> PayrollConfiguration = { api, company -> api.payrollWindowsConfiguration(company) },
    private val summariesRead: suspend (WorkPassApi, String, String, String, String, Int) -> PayrollPage<PayrollSummary> = { api, company, scope, month, status, page -> api.payrollWindowsSummaries(company, scope, month, status, page) },
) {
    private val mutable = MutableStateFlow<PayrollSettlementState?>(null)
    val state = mutable.asStateFlow()
    private var generation = 0L
    private var job: Job? = null
    private fun identity() = bootstrap()?.let { PayrollSessionIdentity.from(client().server.toString(), it) }
    private fun valid(ticket: Long, id: PayrollSessionIdentity) = generation == ticket && mutable.value?.identity == id && identity() == id
    fun clear() { generation++; job?.cancel(); job = null; mutable.value = null }
    internal data class PrintLease(val generation: Long, val identity: PayrollSessionIdentity, val payrollId: String,
        val version: Int, val publicationId: String, val publicationVersion: Int, val calculationId: String)
    internal fun printLease(): PrintLease? {
        val s = mutable.value ?: return null
        val d = s.detail ?: return null
        if (s.view != PayrollView.DETAIL || s.scope != "mine" || s.loading || s.payrollId != d.id || !d.canPrintEmployeePayslip ||
            d.status != "approved" || d.publicationStatus != "published" || d.windowPeriod?.kind != "regular_window") return null
        return PrintLease(generation, s.identity, d.id, d.version, d.publicationId ?: return null,
            d.publicationVersion ?: return null, d.calculationId ?: return null).takeIf { isPrintCurrent(it) }
    }
    internal fun isPrintCurrent(lease: PrintLease): Boolean {
        val s = mutable.value ?: return false
        val d = s.detail ?: return false
        return valid(lease.generation, lease.identity) && s.view == PayrollView.DETAIL && s.scope == "mine" && !s.loading &&
            s.payrollId == lease.payrollId && d.id == lease.payrollId && d.version == lease.version && d.canPrintEmployeePayslip &&
            d.publicationId == lease.publicationId && d.publicationVersion == lease.publicationVersion && d.calculationId == lease.calculationId &&
            d.status == "approved" && d.publicationStatus == "published" && d.windowPeriod?.kind == "regular_window"
    }
    internal suspend fun prepareEmployeePrint(lease: PrintLease): String {
        fun requireCurrent() { if (!isPrintCurrent(lease)) throw CancellationException("identity_changed") }
        suspend fun recheck(api: WorkPassApi) {
            val d = api.payrollWindowsDetail(lease.identity.companyId, "mine", lease.payrollId)
            d.validate(lease.payrollId, lease.identity.personId, "mine")
            require(d.canPrintEmployeePayslip && d.version == lease.version && d.publicationId == lease.publicationId &&
                d.publicationVersion == lease.publicationVersion && d.calculationId == lease.calculationId && d.status == "approved" &&
                d.publicationStatus == "published" && d.windowPeriod?.kind == "regular_window") { "payroll_print_changed" }
            requireCurrent()
        }
        requireCurrent(); val api = client(); recheck(api)
        val html = api.employeePayslipHtml(lease.identity.companyId, lease.payrollId)
        requireCurrent(); recheck(api); requireCurrent()
        return html
    }
    private fun empty(s: PayrollSettlementState) = s.copy(records = null, detail = null, lines = null, sources = null, provenances = null, slices = null, allocations = null, historicalAllocations = null, payments = null, roundingAllocations = null, deferredAllowances = null, time = null, leave = null, calculation = null, quantity = null)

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
                        val denied = e is ApiException && e.status in listOf(403, 404)
                        val s = empty(mutable.value!!)
                        mutable.value = s.copy(configuration = if (denied) null else s.configuration, pending = if (denied) null else s.pending,
                            error = when {
                                denied -> "payroll_unavailable"
                                e.message == "payroll_upgrade_required" || (e is ApiException && e.reasonCode == "payroll_upgrade_required") -> "payroll_upgrade_required"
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
    private suspend fun config(ticket: Long, id: PayrollSessionIdentity, api: WorkPassApi): PayrollConfiguration? {
        val value = configurationRead(api, id.companyId); value.validate(id.personId)
        if (!valid(ticket, id)) return null
        mutable.value = mutable.value!!.copy(configuration = value, pending = journal.read(id))
        return value
    }
    private fun allow(config: PayrollConfiguration, scope: String) {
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
        mutable.value = PayrollSettlementState(id, month)
        if (runCatching { YearMonth.parse(month) }.isFailure) { mutable.value = mutable.value!!.copy(error = "invalid_date"); return null }
        return list(initial = true)
    }
    /** Safe linked original: no list visibility or posting-month guess substitutes for exact authorization. */
    fun openExact(month: String, scope: String, payrollId: String): Job? {
        clear(); val id = identity() ?: return null
        if (scope !in setOf("mine", "management") || payrollId.isBlank() || runCatching { YearMonth.parse(month) }.isFailure) return null
        mutable.value = PayrollSettlementState(id, month, scope = scope)
        return detail(payrollId)
    }
    fun list(page: Int = 1, scope: String? = null, status: String? = null, initial: Boolean = false): Job? {
        val s = mutable.value ?: return null
        if (page < 1 || (scope != null && scope !in setOf("mine", "management")) || (status != null && status !in setOf("", "draft", "approved", "void"))) return null
        mutable.value = empty(s).copy(view = PayrollView.LIST, scope = scope ?: s.scope, status = status ?: s.status, listPage = page, payrollId = null, related = null, message = null)
        return request { ticket, id, api ->
            val c = config(ticket, id, api) ?: return@request
            val current = mutable.value!!
            val selected = if (initial && c.canReadManagement) "management" else current.scope
            allow(c, selected)
            if (valid(ticket, id)) mutable.value = current.copy(scope = selected)
            val values = page(page) { summariesRead(api, id.companyId, selected, current.month, current.status, it) }
            require(values.items.map { it.id }.distinct().size == values.items.size) { "invalid_response" }
            values.items.forEach { it.validate(id.personId, selected); require(it.period == current.month) { "invalid_response" } }
            if (valid(ticket, id)) mutable.value = mutable.value!!.copy(records = values, listPage = values.page)
        }
    }
    fun openSummary(row: PayrollSummary): Job? {
        val s = mutable.value ?: return null
        if (s.loading || !row.canOpenRecord || s.records?.items?.contains(row) != true) return null
        return detail(row.id)
    }
    fun detail(payrollId: String, tab: PayrollTab = PayrollTab.SUMMARY, page: Int = 1, lineId: String? = null, provenanceId: String? = null): Job? {
        val s = mutable.value ?: return null
        if (payrollId.isBlank() || page < 1) return null
        mutable.value = empty(s).copy(view = PayrollView.DETAIL, payrollId = payrollId, tab = tab, sectionPage = page, lineId = lineId, provenanceId = provenanceId, related = null)
        return request { ticket, id, api ->
            val c = config(ticket, id, api) ?: return@request; val selected = mutable.value!!.scope; allow(c, selected)
            val value = api.payrollWindowsDetail(id.companyId, selected, payrollId); value.validate(payrollId, id.personId, selected)
            if (!valid(ticket, id)) return@request
            var updated = mutable.value!!.copy(detail = value)
            val publicationId = if (selected == "mine" && value.mode == "source") value.publicationId else null
            val publicationVersion = if (publicationId != null) value.publicationVersion else null
            val payrollVersion = if (selected == "management") value.version else null
            when (tab) {
                PayrollTab.SUMMARY, PayrollTab.LEAVE -> Unit
                PayrollTab.LINES -> {
                    val rows = page(page) { api.payrollWindowsSection<PayrollLine>(id.companyId, selected, payrollId, tab.query, it, value.calculationId, expectedPublicationId = publicationId, expectedPublicationContentVersion = publicationVersion, expectedPayrollVersion = payrollVersion) }
                    rows.items.forEach {
                        it.validate(selected == "mine")
                        if (value.windowPeriod?.kind == "regular_window") require(it.windowRounding != null && it.windowRounding.naturalMonth in value.windowPeriod.naturalMonths) { "invalid_response" }
                        else require(it.windowRounding == null) { "invalid_response" }
                    }; updated = updated.copy(lines = rows, sectionPage = rows.page)
                }
                PayrollTab.SOURCES -> {
                    require(value.canReadSources) { "invalid_response" }
                    val rows = page(page) { api.payrollWindowsSection<PayrollSource>(id.companyId, selected, payrollId, tab.query, it, value.calculationId, lineId, expectedPublicationId = publicationId, expectedPublicationContentVersion = publicationVersion, expectedPayrollVersion = payrollVersion) }
                    rows.items.forEach { it.quantity?.validate() }; updated = updated.copy(sources = rows, sectionPage = rows.page)
                }
                PayrollTab.PROVENANCE -> {
                    require(value.canReadSources) { "invalid_response" }
                    val rows = page(page) { api.payrollWindowsSection<PayrollProvenance>(id.companyId, selected, payrollId, tab.query, it, value.calculationId, expectedPublicationId = publicationId, expectedPublicationContentVersion = publicationVersion, expectedPayrollVersion = payrollVersion) }
                    updated = updated.copy(provenances = rows, sectionPage = rows.page)
                }
                PayrollTab.SLICES -> {
                    require(value.canReadSources) { "invalid_response" }
                    val rows = page(page) { api.payrollWindowsSection<PayrollTimeSlice>(id.companyId, selected, payrollId, tab.query, it, value.calculationId, provenance = provenanceId, expectedPublicationId = publicationId, expectedPublicationContentVersion = publicationVersion, expectedPayrollVersion = payrollVersion) }
                    updated = updated.copy(slices = rows, sectionPage = rows.page)
                }
                PayrollTab.ALLOCATIONS -> {
                    if (selected == "mine") {
                        val rows = page(page) { api.payrollHistoricalAllocations(id.companyId, payrollId, it, value.calculationId, publicationId, publicationVersion) }
                        updated = updated.copy(historicalAllocations = rows, sectionPage = rows.page)
                    } else {
                        val rows = page(page) { api.payrollWindowsSection<PayrollAllocation>(id.companyId, selected, payrollId, tab.query, it, value.calculationId, expectedPublicationId = publicationId, expectedPublicationContentVersion = publicationVersion, expectedPayrollVersion = payrollVersion) }
                        rows.items.forEach { payrollAmountChecked(it.amountCents); it.adoptedAmountCents?.let(::payrollAmountChecked) }; updated = updated.copy(allocations = rows, sectionPage = rows.page)
                    }
                }
                PayrollTab.PAYMENTS -> {
                    require(value.currentPayment.canOpenPaymentRecords) { "invalid_response" }
                    val rows = page(page) { api.payrollWindowsSection<PayrollPayment>(id.companyId, selected, payrollId, tab.query, it, value.calculationId, expectedPublicationId = publicationId, expectedPublicationContentVersion = publicationVersion, expectedPayrollVersion = payrollVersion) }
                    rows.items.forEach { it.validate(selected == "mine") }; updated = updated.copy(payments = rows, sectionPage = rows.page)
                }
                PayrollTab.ROUNDING -> {
                    val rows = page(page) { api.payrollWindowsSection<PayrollWindowRoundingAllocation>(id.companyId, selected, payrollId, tab.query, it, value.calculationId, expectedPublicationId = publicationId, expectedPublicationContentVersion = publicationVersion, expectedPayrollVersion = payrollVersion) }
                    rows.items.forEach { it.validate(payrollId, selected == "mine") }; updated = updated.copy(roundingAllocations = rows, sectionPage = rows.page)
                }
                PayrollTab.DEFERRED -> {
                    val rows = page(page) { api.payrollWindowsSection<PayrollWindowDeferredAllowance>(id.companyId, selected, payrollId, tab.query, it, value.calculationId, expectedPublicationId = publicationId, expectedPublicationContentVersion = publicationVersion, expectedPayrollVersion = payrollVersion) }
                    rows.items.forEach { it.validate() }; updated = updated.copy(deferredAllowances = rows, sectionPage = rows.page)
                }
            }
            if (valid(ticket, id)) mutable.value = updated
        }
    }
    private fun payrollAmountChecked(value: Long) { require(value in 0..100_000_000) { "invalid_response" } }
    fun tab(tab: PayrollTab): Job? = mutable.value?.payrollId?.let { detail(it, tab) }
    fun sectionPage(page: Int): Job? = mutable.value?.let { s -> s.payrollId?.let { detail(it, s.tab, page, s.lineId, s.provenanceId) } }
    fun lineSources(row: PayrollLine): Job? {
        val s = mutable.value ?: return null
        if (s.lines?.items?.contains(row) != true || s.detail?.canReadSources != true) return null
        return detail(s.payrollId!!, PayrollTab.SOURCES, lineId = row.id)
    }
    fun provenanceSlices(row: PayrollProvenance): Job? {
        val s = mutable.value ?: return null
        if (s.provenances?.items?.contains(row) != true) return null
        return detail(s.payrollId!!, PayrollTab.SLICES, provenanceId = row.id)
    }
    fun openRelated(row: PayrollSource): Job? {
        val s = mutable.value ?: return null; val ref = row.reference; val person = s.detail?.personId ?: return null
        if (s.loading || s.sources?.items?.contains(row) != true || !ref.canOpenRecord || ref.id.isNullOrBlank() || ref.kind !in setOf("timesheet", "attendance_calculation", "quantity_statement", "leave")) return null
        if (ref.kind == "leave" && ref.leaveDetailScope !in setOf("mine", "review")) return null
        if (ref.kind == "attendance_calculation" && ref.businessDate == null) return null
        mutable.value = empty(s).copy(view = PayrollView.RELATED, related = ref, relatedFrom = PayrollTab.SOURCES)
        return request { ticket, id, api ->
            val c = config(ticket, id, api) ?: return@request; allow(c, s.scope)
            // Re-read exact payroll and source page before following the original-record link.
            val current = api.payrollWindowsDetail(id.companyId, s.scope, s.payrollId!!); current.validate(s.payrollId, id.personId, s.scope)
            require(current.personId == person && current.canReadSources) { "invalid_response" }
            val rows = api.payrollWindowsSection<PayrollSource>(id.companyId, s.scope, current.id, "sources", s.sectionPage, current.calculationId, s.lineId, expectedPublicationId = if (s.scope == "mine" && current.mode == "source") current.publicationId else null, expectedPublicationContentVersion = if (s.scope == "mine" && current.mode == "source") current.publicationVersion else null, expectedPayrollVersion = if (s.scope == "management") current.version else null)
            rows.validate(s.sectionPage)
            val allowed = rows.items.singleOrNull { it.reference.key == ref.key }?.reference
            require(allowed?.id == ref.id && allowed.kind == ref.kind && allowed.canOpenRecord) { "invalid_response" }
            if (!valid(ticket, id)) return@request
            var result = mutable.value!!
            when (ref.kind) {
                "timesheet" -> { val value = api.conflictTimesheet(id.companyId, ref.id) ?: throw ApiException("unavailable", 404); require(value.personId == person) { "invalid_response" }; result = result.copy(time = value) }
                "leave" -> { require(allowed.leaveDetailScope in setOf("mine", "review")) { "invalid_response" }; val value = api.conflictLeave(id.companyId, allowed.leaveDetailScope!!, ref.id) ?: throw ApiException("unavailable", 404); require(value.personId == person) { "invalid_response" }; result = result.copy(leave = value) }
                "quantity_statement" -> {
                    val value = api.quantityStatement(id.companyId, ref.id)
                    require(value.id == ref.id && value.personId == person && value.preview.personId == person) { "invalid_response" }
                    require(value.preview.allowances.all { line -> if (line.rateVisibility == "provided") value.canReadRates && line.rate != null else line.rate == null }) { "invalid_response" }
                    result = result.copy(quantity = value)
                }
                "attendance_calculation" -> result = result.copy(calculation = api.attendanceSavedCalculation(id.companyId, person, ref.businessDate!!, ref.id))
            }
            if (valid(ticket, id)) mutable.value = result
        }
    }
    fun openDeferred(row: PayrollWindowDeferredAllowance): Job? {
        val s = mutable.value ?: return null; val person = s.detail?.personId ?: return null
        if (s.loading || !row.canOpenRecord || s.deferredAllowances?.items?.contains(row) != true) return null
        val ref = PayrollSourceReference(row.occurrenceKey, "quantity_statement", row.statementId, null, row.label, null, emptyList(), true)
        mutable.value = empty(s).copy(view = PayrollView.RELATED, related = ref, relatedFrom = PayrollTab.DEFERRED)
        return request { ticket, id, api ->
            val c = config(ticket, id, api) ?: return@request; allow(c, s.scope)
            val current = api.payrollWindowsDetail(id.companyId, s.scope, s.payrollId!!); current.validate(s.payrollId, id.personId, s.scope)
            require(current.personId == person) { "invalid_response" }
            val rows = api.payrollWindowsSection<PayrollWindowDeferredAllowance>(id.companyId, s.scope, current.id, "deferredAllowances", s.sectionPage, current.calculationId, expectedPublicationId = if (s.scope == "mine" && current.mode == "source") current.publicationId else null, expectedPublicationContentVersion = if (s.scope == "mine" && current.mode == "source") current.publicationVersion else null, expectedPayrollVersion = if (s.scope == "management") current.version else null)
            rows.validate(s.sectionPage); rows.items.forEach { it.validate() }
            val allowed = rows.items.singleOrNull { it.occurrenceKey == row.occurrenceKey && it.statementId == row.statementId && it.code == row.code }
            require(allowed?.canOpenRecord == true) { "invalid_response" }
            if (!valid(ticket, id)) return@request
            val value = api.quantityStatement(id.companyId, row.statementId)
            require(value.id == row.statementId && value.personId == person && value.preview.personId == person) { "invalid_response" }
            require(value.preview.allowances.all { line -> if (line.rateVisibility == "provided") value.canReadRates && line.rate != null else line.rate == null }) { "invalid_response" }
            if (valid(ticket, id)) mutable.value = mutable.value!!.copy(quantity = value)
        }
    }
    fun acknowledge(): Job? {
        val s = mutable.value ?: return null; val d = s.detail ?: return null; val pub = d.publication ?: return null
        if (s.loading || s.pending != null || s.scope != "mine" || d.personId != s.identity.personId || d.status != "approved" || pub.status != "published" || !pub.canAcknowledge) return null
        return send(PendingPayrollAcknowledgement(s.identity, d.id, pub.id, pub.contentVersion, UUID.randomUUID().toString(), System.currentTimeMillis()), true)
    }
    private fun send(pending: PendingPayrollAcknowledgement, first: Boolean): Job? {
        val s = mutable.value ?: return null; if (s.loading || s.identity != pending.identity) return null
        return request { ticket, id, api ->
            config(ticket, id, api) ?: return@request
            if (first) { require(journal.read(id) == null) { "payroll_unknown_outcome" }; journal.write(pending) }
            else require(journal.read(id) == pending) { "payroll_request_changed" }
            if (!valid(ticket, id)) return@request
            mutable.value = mutable.value!!.copy(pending = pending, receiptMissing = false)
            val result = try { api.payrollWindowsAcknowledge(id.companyId, pending.payload()) }
            catch (e: ApiException) {
                // The server replays a committed key before any validation, so a refusal of this exact key
                // (first send or retry after a missing receipt) proves nothing was committed under it.
                if (valid(ticket, id) && e.status in definitiveAckRefusals) { journal.clear(pending); mutable.value = mutable.value!!.copy(pending = null) }
                throw e
            }
            result.validateAcknowledgement(pending.payrollId)
            if (valid(ticket, id)) complete(pending, ticket, id, api)
        }
    }
    fun recover(): Job? {
        val s = mutable.value ?: return null; val pending = s.pending ?: return null; if (s.loading) return null
        return request { ticket, id, api ->
            require(journal.read(id) == pending) { "payroll_request_changed" }
            val result = try { api.payrollWindowsReceipt(id.companyId, pending.requestKey) }
            catch (e: ApiException) {
                if (e.status != 404) throw e
                if (valid(ticket, id)) mutable.value = empty(mutable.value!!).copy(configuration = null, pending = pending, receiptMissing = true, error = "payroll_unknown_outcome")
                return@request
            }
            result.validateAcknowledgement(pending.payrollId)
            if (valid(ticket, id)) complete(pending, ticket, id, api)
        }
    }
    fun retryOriginal(): Job? { val s = mutable.value ?: return null; return if (s.receiptMissing) s.pending?.let { send(it, false) } else null }
    private suspend fun complete(pending: PendingPayrollAcknowledgement, ticket: Long, id: PayrollSessionIdentity, api: WorkPassApi) {
        journal.clear(pending)
        mutable.value = empty(mutable.value!!).copy(pending = null, receiptMissing = false, message = "payroll_ack_committed", view = PayrollView.DETAIL, scope = "mine", payrollId = pending.payrollId, tab = PayrollTab.SUMMARY)
        // The known receipt is retained as a success even if the subsequent detail is withdrawn.
        val value = api.payrollWindowsDetail(id.companyId, "mine", pending.payrollId); value.validate(pending.payrollId, id.personId, "mine")
        if (valid(ticket, id)) mutable.value = mutable.value!!.copy(detail = value)
    }
    fun refresh(): Job? = mutable.value?.let { s -> when (s.view) {
        PayrollView.LIST -> list(s.listPage)
        PayrollView.DETAIL -> s.payrollId?.let { detail(it, s.tab, s.sectionPage, s.lineId, s.provenanceId) }
        PayrollView.RELATED -> s.payrollId?.let { detail(it, s.relatedFrom, s.sectionPage, s.lineId) }
    } }
    fun back(): Job? = mutable.value?.let { s -> if (s.view == PayrollView.RELATED) s.payrollId?.let { detail(it, s.relatedFrom, s.sectionPage, s.lineId) } else list(s.listPage) }
}
