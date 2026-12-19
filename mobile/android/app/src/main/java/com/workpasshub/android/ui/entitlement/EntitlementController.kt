package com.workpasshub.android.ui.entitlement

import com.workpasshub.android.data.*
import com.workpasshub.android.data.entitlement.*
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import kotlinx.serialization.json.*
import java.util.UUID

enum class EntitlementView { ACCOUNTS, ACCOUNT, LOT, REVOCATIONS, REVOCATION, LEAVE, ACCRUAL, CALCULATION }
enum class EntitlementAccountTab { LOTS, LEDGER, CYCLES }
data class EntitlementState(
    val identity: EntitlementIdentity, val companyName: String,
    val view: EntitlementView = EntitlementView.ACCOUNTS, val tab: EntitlementAccountTab = EntitlementAccountTab.LOTS,
    val configuration: EntitlementConfiguration? = null,
    val accounts: Page<EntitlementAccount> = Page(), val accountId: String? = null, val account: EntitlementAccount? = null,
    val lots: Page<EntitlementLot> = Page(), val events: Page<EntitlementEvent> = Page(), val cycles: Page<EntitlementCycle> = Page(),
    val lotId: String? = null, val lot: EntitlementLotDetail? = null,
    val revocations: Page<LeaveRevocation> = Page(), val scope: String = "mine", val revocationId: String? = null, val revocation: LeaveRevocation? = null,
    val leaveId: String? = null, val leaveScope: String = "mine", val leave: LeaveRequest? = null,
    val rosterCapability: LeaveFormatCapabilities? = null,
    val accrual: EntitlementAccrualPreview? = null, val calculation: JsonObject? = null,
    val pending: PendingEntitlementRequest? = null, val receiptMissing: Boolean = false,
    val loading: Boolean = false, val error: String? = null, val message: String? = null, val unsupported: Boolean = false,
)

class EntitlementController(
    private val coroutineScope: CoroutineScope, private val client: () -> WorkPassApi, private val bootstrap: () -> Bootstrap?,
    private val journal: EntitlementJournal, private val unauthorized: () -> Unit,
    private val accessDenied: () -> Unit = {}, private val committed: (String) -> Unit = {},
) {
    private val mutable = MutableStateFlow<EntitlementState?>(null)
    val state = mutable.asStateFlow()
    private var generation = 0L
    private var job: Job? = null
    private fun identity() = bootstrap()?.let { EntitlementIdentity.from(client().server.toString(), it) }
    private fun valid(ticket: Long, id: EntitlementIdentity) = generation == ticket && mutable.value?.identity == id && identity() == id
    fun clear() { generation++; job?.cancel(); job = null; mutable.value = null }
    private fun empty(s: EntitlementState) = s.copy(accounts = Page(), account = null, lots = Page(), events = Page(), cycles = Page(), lot = null, revocations = Page(), revocation = null, leave = null, rosterCapability = null, accrual = null, calculation = null)
    private fun initialize(): EntitlementState? {
        val b = bootstrap() ?: return null; val id = identity() ?: return null
        clear(); val result = EntitlementState(id, b.company!!.name); mutable.value = result; return result
    }
    private fun request(configurationProbe: Boolean = false, block: suspend (Long, EntitlementIdentity, WorkPassApi) -> Unit) {
        val before = mutable.value ?: return
        val ticket = ++generation; job?.cancel(); val api = client()
        mutable.value = before.copy(loading = true, error = null, message = null)
        job = coroutineScope.launch {
            try { block(ticket, before.identity, api) }
            catch (e: CancellationException) { throw e }
            catch (e: Exception) {
                if (valid(ticket, before.identity)) {
                    if (e is ApiException && e.status == 401) { clear(); unauthorized() }
                    else {
                        val denied = e is ApiException && e.status in listOf(403, 404)
                        val unsupported = configurationProbe && mutable.value?.configuration == null && e is ApiException && e.status == 404
                        val value = empty(mutable.value!!)
                        val errorCode = when {
                            unsupported -> "unsupported"
                            denied -> "unavailable"
                            e.message in listOf("entitlement_unknown_outcome", "entitlement_recovery_unreadable", "invalid_response", "leave_format_unsupported") -> e.message
                            e is ApiException -> e.reasonCode?.takeIf { it.startsWith("entitlement_") || it == "source_changed" } ?: "request_failed"
                            e is java.io.IOException -> "network_error"
                            else -> "request_failed"
                        }
                        mutable.value = value.copy(
                            configuration = if (denied) null else value.configuration,
                            pending = if (denied) null else value.pending,
                            unsupported = unsupported,
                            error = errorCode,
                        )
                        if (denied && !unsupported) accessDenied()
                    }
                }
            } finally {
                if (valid(ticket, before.identity)) mutable.value = mutable.value!!.copy(loading = false)
                else if (generation == ticket && mutable.value?.identity == before.identity) { clear(); accessDenied() }
            }
        }
    }
    private suspend fun config(ticket: Long, id: EntitlementIdentity, api: WorkPassApi): EntitlementConfiguration? {
        val capability = api.leaveFormatCapabilities(id.companyId, id.userId)
        if (!valid(ticket, id)) return null
        val roster = capability.matches(id.companyId, id.userId)
        val configuration = api.entitlementConfiguration(id.companyId, rosterV2 = roster)
        require(configuration.personId == id.personId && configuration.limits.maxPageSize in 1..50) { "invalid_response" }
        configuration.policies.forEach { entitlementMode(it.calculationMode, roster) }
        if (!valid(ticket, id)) return null
        mutable.value = mutable.value!!.copy(configuration = configuration, pending = journal.read(id), rosterCapability = capability)
        return configuration
    }
    private fun <T> checkPage(page: Page<T>) { require(page.page > 0 && page.pageSize in 1..50 && page.total >= 0 && page.items.size <= page.pageSize) { "invalid_response" } }
    private suspend fun <T> page(requested: Int, read: suspend (Int) -> Page<T>): Page<T> {
        var result = read(requested); checkPage(result)
        val last = maxOf(1, (result.total + result.pageSize - 1) / result.pageSize)
        if (requested > last) { result = read(last); checkPage(result) }
        return result
    }
    private suspend fun leaveCapability(ticket: Long, identity: EntitlementIdentity, api: WorkPassApi): LeaveFormatCapabilities {
        val capability = api.leaveFormatCapabilities(identity.companyId, identity.userId)
        if (!valid(ticket, identity)) throw CancellationException("identity_changed")
        mutable.value = mutable.value!!.copy(rosterCapability = capability)
        return capability
    }
    fun open() { initialize() ?: return; accounts() }
    fun accounts(page: Int = 1) {
        val s = mutable.value ?: return; if (page < 1) return
        mutable.value = empty(s).copy(view = EntitlementView.ACCOUNTS, accountId = null)
        request(configurationProbe = true) { ticket, id, api ->
            val c = config(ticket, id, api) ?: return@request
            if (c.personId == null) return@request
            val roster = mutable.value?.rosterCapability?.matches(id.companyId, id.userId) == true
            val rows = page(page) { api.entitlementAccounts(id.companyId, c.personId, it, rosterV2 = roster) }
            rows.items.forEach { it.validate(person = c.personId, rosterV2 = roster) }
            if (valid(ticket, id)) mutable.value = mutable.value!!.copy(accounts = rows)
        }
    }
    fun account(id: String, tab: EntitlementAccountTab = EntitlementAccountTab.LOTS, page: Int = 1) {
        val s = mutable.value ?: return; if (id.isBlank() || page < 1) return
        mutable.value = empty(s).copy(view = EntitlementView.ACCOUNT, accountId = id, tab = tab)
        request { ticket, identity, api ->
            config(ticket, identity, api) ?: return@request
            val roster = mutable.value?.rosterCapability?.matches(identity.companyId, identity.userId) == true
            val row = api.entitlementAccount(identity.companyId, id, rosterV2 = roster); row.validate(id, rosterV2 = roster)
            // Account links never widen a non-manager's access to another person's annual funds.
            require(mutable.value?.configuration?.canManage == true || row.personId == identity.personId) { "invalid_response" }
            when (tab) {
                EntitlementAccountTab.LOTS -> {
                    val rows = page(page) { api.entitlementLots(identity.companyId, id, it, rosterV2 = roster) }; rows.items.forEach { it.validate(id, row.calculationMode, roster) }
                    if (valid(ticket, identity)) mutable.value = mutable.value!!.copy(account = row, lots = rows)
                }
                EntitlementAccountTab.LEDGER -> {
                    val rows = page(page) { api.entitlementLedger(identity.companyId, id, it, rosterV2 = roster) }; rows.items.forEach { it.validate(id, row.calculationMode, roster) }
                    if (valid(ticket, identity)) mutable.value = mutable.value!!.copy(account = row, events = rows)
                }
                EntitlementAccountTab.CYCLES -> {
                    val rows = page(page) { api.entitlementCycles(identity.companyId, id, it, rosterV2 = roster) }
                    rows.items.forEach { it.validate(row, roster) }
                    if (valid(ticket, identity)) mutable.value = mutable.value!!.copy(account = row, cycles = rows)
                }
            }
        }
    }
    fun lot(id: String) {
        val s = mutable.value ?: initialize() ?: return
        if (id.isBlank()) return
        mutable.value = empty(s).copy(view = EntitlementView.LOT, lotId = id)
        request { ticket, identity, api ->
            config(ticket, identity, api) ?: return@request
            val roster = mutable.value?.rosterCapability?.matches(identity.companyId, identity.userId) == true
            val detail = api.entitlementLot(identity.companyId, id, rosterV2 = roster)
            detail.account.validate(rosterV2 = roster); detail.lot.validate(detail.account.id, detail.account.calculationMode, roster)
            require(detail.lot.id == id && (mutable.value?.configuration?.canManage == true || detail.account.personId == identity.personId)) { "invalid_response" }
            detail.cycle?.validate(detail.account, roster)
            require(mutable.value?.configuration?.canManage == true || (detail.lot.managementReason == null && detail.applicabilityBasis == null)) { "invalid_response" }
            if (valid(ticket, identity)) mutable.value = mutable.value!!.copy(lot = detail, accountId = detail.account.id)
        }
    }
    fun revocations(scope: String = "mine", page: Int = 1) {
        val s = mutable.value ?: initialize() ?: return
        if (scope !in listOf("mine", "review") || page < 1) return
        mutable.value = empty(s).copy(view = EntitlementView.REVOCATIONS, scope = scope)
        request(configurationProbe = true) { ticket, identity, api ->
            val c = config(ticket, identity, api) ?: return@request
            if (scope == "review" && !c.canReviewRevocations) throw ApiException("unavailable", 403)
            val capability = leaveCapability(ticket, identity, api)
            val roster = capability.matches(identity.companyId, identity.userId)
            val rows = page(page) { api.entitlementRevocations(identity.companyId, scope, it, rosterV2 = roster) }
            rows.items.forEach { it.validate(capability = capability.takeIf { roster }) }
            if (valid(ticket, identity)) mutable.value = mutable.value!!.copy(revocations = rows)
        }
    }
    fun revocation(id: String) {
        val s = mutable.value ?: initialize() ?: return; if (id.isBlank()) return
        mutable.value = empty(s).copy(view = EntitlementView.REVOCATION, revocationId = id)
        request { ticket, identity, api ->
            config(ticket, identity, api) ?: return@request
            val capability = leaveCapability(ticket, identity, api)
            val roster = capability.matches(identity.companyId, identity.userId)
            val row = api.entitlementRevocation(identity.companyId, id, rosterV2 = roster); row.validate(id, capability.takeIf { roster })
            if (valid(ticket, identity)) mutable.value = mutable.value!!.copy(revocation = row)
        }
    }
    fun leave(id: String, scope: String) {
        val s = mutable.value ?: initialize() ?: return
        if (scope !in listOf("mine", "review") || id.isBlank()) return
        mutable.value = empty(s).copy(view = EntitlementView.LEAVE, leaveId = id, leaveScope = scope)
        request { ticket, identity, api ->
            config(ticket, identity, api) ?: return@request
            val capability = leaveCapability(ticket, identity, api)
            val roster = capability.matches(identity.companyId, identity.userId)
            val row = api.conflictLeave(identity.companyId, scope, id, rosterV2 = roster) ?: throw ApiException("unavailable", 404)
            row.funding?.validate(row.durationMinutes, saved = true)
            if (valid(ticket, identity)) mutable.value = mutable.value!!.copy(leave = row)
        }
    }
    fun accrual() {
        val s = mutable.value ?: return; val row = s.account ?: return
        if (!row.canAccrue || s.pending != null || s.loading) return
        val policy = s.configuration?.policies?.singleOrNull { it.key == row.policyKey } ?: return
        mutable.value = empty(s).copy(view = EntitlementView.ACCRUAL)
        request { ticket, identity, api ->
            val capability = leaveCapability(ticket, identity, api)
            val roster = capability.matches(identity.companyId, identity.userId)
            require(entitlementMode(policy.calculationMode, roster) == entitlementMode(row.calculationMode, roster)) { "leave_format_unsupported" }
            val preview = api.entitlementAccrualPreview(identity.companyId, row.personId, policy.id, rosterV2 = roster)
            require(preview.person.id == row.personId && preview.policy.id == policy.id && preview.fingerprint.isNotBlank()) { "invalid_response" }
            require(entitlementMode(preview.policy.calculationMode, roster) == entitlementMode(row.calculationMode, roster)) { "leave_format_unsupported" }
            entitlementTicks(preview.policy.unit, preview.policy.ticksPerUnit, preview.totalTicks)
            preview.periods.forEach { entitlementTicks(preview.policy.unit, preview.policy.ticksPerUnit, it.ticks) }
            if (valid(ticket, identity)) mutable.value = mutable.value!!.copy(accrual = preview)
        }
    }
    fun applyAccrual() {
        val p = mutable.value?.accrual ?: return; if (!p.canApply) return
        mutate("accrual.apply", buildJsonObject { put("personId", p.person.id); put("policyId", p.policy.id); put("fingerprint", p.fingerprint) })
    }
    fun requestRevocation(reason: String) {
        val row = mutable.value?.leave ?: return
        if (!row.canRequestRevocation || row.status != "approved" || reason.trim().length !in 1..1000) return
        mutate("revocation.request", buildJsonObject { put("requestId", row.id); put("version", row.version); put("reason", reason.trim()) })
    }
    fun decideRevocation(action: String, reason: String) {
        val row = mutable.value?.revocation ?: return
        if (row.status != "pending" || reason.trim().length !in 1..1000) return
        if (action == "cancel" && !row.canCancel) return
        if (action in listOf("approved", "rejected") && !row.canReview) return
        if (action == "approved" && row.blockers.isNotEmpty()) return
        if (action !in listOf("cancel", "approved", "rejected")) return
        mutate(if (action == "cancel") "revocation.cancel" else "revocation.review", buildJsonObject {
            put("id", row.id); put("version", row.version); put("reason", reason.trim()); if (action != "cancel") put("decision", action)
        })
    }
    private fun mutate(action: String, data: JsonObject) {
        val s = mutable.value ?: return; if (s.loading || s.pending != null) return
        val isRoster = (action == "revocation.request" && s.leave?.calculationMode == "roster") || (action in setOf("revocation.cancel", "revocation.review") && s.revocation?.calculationMode == "roster") || (action == "accrual.apply" && s.accrual?.policy?.calculationMode == "roster")
        if (isRoster && (s.rosterCapability?.matches(s.identity.companyId, s.identity.userId) != true || (action == "revocation.review" && s.rosterCapability.rosterRevocationReview != true))) return
        val request = PendingEntitlementRequest(s.identity, "api/hr/leave-entitlements", action, JsonObject(data + ("idempotencyKey" to JsonPrimitive(UUID.randomUUID().toString()))), System.currentTimeMillis(), if (isRoster) "roster-v2" else null)
        send(request, first = true)
    }
    fun submitLeave(draft: LeaveDraft, preview: LeavePreview, capability: LeaveFormatCapabilities? = null, policyMode: String? = null) {
        require(preview.canSubmit) { "leave_preview_stale" }
        require(preview.managed) { "leave_preview_stale" }; preview.validateFor(draft, capability, policyMode)
        val currentIdentity = identity() ?: throw IllegalStateException("session_expired")
        // Do not cancel an outstanding submission or close a new draft when the
        // original request is still in flight or must be recovered first.
        check(mutable.value?.let { it.identity.sameJournalSubject(currentIdentity) && it.loading } != true) { "entitlement_request_in_progress" }
        val original = journal.read(currentIdentity)
        if (original != null) {
            mutable.value?.takeIf { it.identity == currentIdentity }?.let { mutable.value = it.copy(pending = original, error = "entitlement_unknown_outcome") }
            throw IllegalStateException("entitlement_unknown_outcome")
        }
        val request = PendingEntitlementRequest(currentIdentity, "api/hr/mobile/leave", "submit", draft.submission(preview.funding?.fingerprint, preview.previewFingerprint, preview.yearBreakdown != null), System.currentTimeMillis(), if (preview.calculationMode == "roster") "roster-v2" else null)
        // Reserve the journal atomically before the editor closes. A second
        // controller can pass the read above, so write must reject its request.
        journal.write(request)
        val s = initialize() ?: throw IllegalStateException("session_expired")
        check(s.identity == currentIdentity) { "identity_changed" }
        mutable.value = s.copy(pending = request)
        send(request, first = true)
    }
    private fun send(pending: PendingEntitlementRequest, first: Boolean) {
        val s = mutable.value ?: return
        // The journal keeps the original subject's request across role/permission changes; the server rechecks authority.
        if (s.loading || !pending.identity.sameJournalSubject(s.identity) || identity() != s.identity) return
        request { ticket, id, api ->
            if (pending.leaveFormat == "roster-v2") {
                val capability = api.leaveFormatCapabilities(id.companyId, id.userId)
                require(capability.matches(id.companyId, id.userId)) { "leave_format_unsupported" }
                if (pending.action == "revocation.review") require(capability.rosterRevocationReview) { "leave_format_unsupported" }
                if (pending.action == "submit") require(capability.rosterSubmit && pending.data["policyId"]?.jsonPrimitive?.contentOrNull in capability.rosterPolicyIds) { "leave_format_unsupported" }
                if (!valid(ticket, id)) return@request
            }
            if (first) {
                val original = journal.read(id)
                if (original != null && original != pending) {
                    if (valid(ticket, id)) mutable.value = mutable.value!!.copy(pending = original)
                    throw IllegalStateException("entitlement_unknown_outcome")
                }
                journal.write(pending)
            } else require(journal.read(id) == pending) { "entitlement_unknown_outcome" }
            if (!valid(ticket, id)) return@request
            mutable.value = mutable.value!!.copy(pending = pending, receiptMissing = false)
            val result = try {
                if (pending.endpoint == "api/hr/mobile/leave") {
                    val json = api.leaveCommand(id.companyId, "submit", pending.data, rosterV2 = pending.leaveFormat == "roster-v2")
                    entitlementJson.decodeFromJsonElement<EntitlementLeaveReceipt>(json).id
                } else api.entitlementCommand(id.companyId, pending.action, pending.data, rosterV2 = pending.leaveFormat == "roster-v2").also { require(it.version > 0) { "invalid_response" } }.id
            } catch (e: ApiException) {
                // A replay refusal cannot prove that the earlier, unknown attempt was not committed.
                if (first && valid(ticket, id) && e.status in listOf(400, 409, 422)) {
                    journal.clear(pending); mutable.value = mutable.value!!.copy(pending = null)
                }
                throw e
            }
            require(result.isNotBlank()) { "invalid_response" }
            if (valid(ticket, id)) complete(pending, result)
        }
    }
    fun recover() {
        val s = mutable.value ?: return; val pending = s.pending ?: return; if (s.loading) return
        request { ticket, id, api ->
            require(journal.read(id) == pending) { "entitlement_unknown_outcome" }
            val result = try {
                if (pending.endpoint == "api/hr/mobile/leave") api.entitlementLeaveReceipt(id.companyId, pending.requestKey, rosterV2 = pending.leaveFormat == "roster-v2").id
                else api.entitlementReceipt(id.companyId, pending.requestKey, rosterV2 = pending.leaveFormat == "roster-v2").also { require(it.version > 0) { "invalid_response" } }.id
            } catch (e: ApiException) {
                if (e.status != 404) throw e
                if (valid(ticket, id)) mutable.value = empty(mutable.value!!).copy(configuration = null, pending = pending, receiptMissing = true, error = "entitlement_unknown_outcome")
                return@request
            }
            require(result.isNotBlank()) { "invalid_response" }
            if (valid(ticket, id)) complete(pending, result)
        }
    }
    fun retryOriginal() { val s = mutable.value ?: return; if (s.receiptMissing) s.pending?.let { send(it, first = false) } }
    private fun complete(pending: PendingEntitlementRequest, result: String) {
        journal.clear(pending)
        mutable.value = mutable.value!!.copy(pending = null, receiptMissing = false, loading = false, message = "committed")
        committed(pending.action)
        when {
            pending.endpoint == "api/hr/mobile/leave" -> leave(result, "mine")
            pending.action == "accrual.apply" -> account(result)
            else -> revocation(result)
        }
        // A later detail-read failure does not turn a known committed action into a failed write.
        if (pending.identity.sameJournalSubject(mutable.value?.identity)) mutable.value = mutable.value!!.copy(message = "committed")
    }
    fun openSource() {
        val s = mutable.value ?: return; val lot = s.lot ?: return; val source = lot.lot.source
        if (!source.canOpenRecord || s.loading) return
        when {
            source.calculationId != null && source.businessDate != null -> {
                mutable.value = empty(s).copy(view = EntitlementView.CALCULATION)
                request { ticket, id, api ->
                    val value = api.attendanceSavedCalculation(id.companyId, lot.account.personId, source.businessDate, source.calculationId)
                    if (valid(ticket, id)) mutable.value = mutable.value!!.copy(calculation = value)
                }
            }
            source.requestId != null -> leave(source.requestId, if (lot.account.personId == s.identity.personId) "mine" else "review")
        }
    }
    fun refresh() {
        val s = mutable.value ?: return
        when (s.view) {
            EntitlementView.ACCOUNTS -> accounts(s.accounts.page)
            EntitlementView.ACCOUNT -> s.accountId?.let { account(it, s.tab, when (s.tab) { EntitlementAccountTab.LOTS -> s.lots.page; EntitlementAccountTab.LEDGER -> s.events.page; EntitlementAccountTab.CYCLES -> s.cycles.page }) }
            EntitlementView.LOT -> s.lotId?.let(::lot)
            EntitlementView.REVOCATIONS -> revocations(s.scope, s.revocations.page)
            EntitlementView.REVOCATION -> s.revocationId?.let(::revocation)
            EntitlementView.LEAVE -> s.leaveId?.let { leave(it, s.leaveScope) }
            EntitlementView.ACCRUAL -> s.accountId?.let { account(it) }
            EntitlementView.CALCULATION -> s.lotId?.let(::lot)
        }
    }
}
