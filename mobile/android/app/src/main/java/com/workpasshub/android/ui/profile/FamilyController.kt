package com.workpasshub.android.ui.profile

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.workpasshub.android.data.*
import com.workpasshub.android.data.profile.*
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.*
import java.security.MessageDigest
import java.util.UUID

/** Self-only, in-memory data; identity changes invalidate every outstanding result. */
class FamilyController(private val scope: CoroutineScope, private val client: () -> WorkPassApi,
    private val bootstrap: () -> Bootstrap?, private val storage: PrivatePreferences? = null, private val unauthorized: () -> Unit) {
    data class State(val identity: ContactIdentity, val items: List<FamilyItem> = emptyList(), val cursor: ContactCursor? = null,
        val enabled: Boolean = false, val loading: Boolean = false, val loaded: Boolean = false, val error: Boolean = false,
        val correctionsAvailable: Boolean = false, val historyStatus: String? = null,
        val history: List<FamilyCorrectionRow> = emptyList(), val historyCursor: ContactCursor? = null,
        val historyLoading: Boolean = false, val historyError: Boolean = false, val historyDetail: FamilyCorrectionDetail? = null,
        val writeAvailable: Boolean = false, val pending: FamilyRecoveryMarker? = null, val recoveryBlocked: Boolean = false,
        val actionLoading: Boolean = false, val actionNotice: String? = null, val canRetry: Boolean = false)
    private val mutable = MutableStateFlow<State?>(null)
    val state = mutable.asStateFlow()
    internal var editDraft by mutableStateOf<FamilyEditDraft?>(null)
        private set
    internal var cancelDraft by mutableStateOf<FamilyCancelDraft?>(null)
        private set
    private val journalJson = Json { ignoreUnknownKeys = false }
    private var pendingPayload: JsonObject? = null
    private var generation = 0L
    private var job: Job? = null
    private fun identity(): ContactIdentity? {
        val b = bootstrap() ?: return null; val company = b.company ?: return null; val member = b.membership ?: return null
        val person = member.personId ?: return null
        if ("self.read" !in b.permissions) return null
        return ContactIdentity(client().server.toString(), b.user.id, company.id, person, member, b.permissions.sorted())
    }
    private fun valid(ticket: Long, id: ContactIdentity) = generation == ticket && mutable.value?.identity == id && identity() == id
    private fun journalKey(id: ContactIdentity): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(listOf(id.server, id.userId, id.companyId, id.personId).joinToString("\u0000").toByteArray())
        return "family-correction:" + digest.joinToString("") { "%02x".format(it.toInt() and 255) }
    }
    fun clear() { generation++; job?.cancel(); job = null; pendingPayload = null; editDraft = null; cancelDraft = null; mutable.value = null }
    fun open() {
        val id = identity() ?: return; clear()
        val marker = try { storage?.getStrict(journalKey(id))?.let { journalJson.decodeFromString<FamilyRecoveryMarker>(it).also { marker -> marker.validate() } } }
            catch (_: Exception) { mutable.value = State(id, recoveryBlocked = true, actionNotice = "storage"); refresh(); return }
        mutable.value = State(id, pending = marker, actionNotice = if (marker != null) "uncertain" else null); refresh()
    }
    fun refresh(more: Boolean = false) {
        val old = mutable.value ?: return
        if (old.loading || old.historyLoading || old.actionLoading || (more && old.cursor == null)) return
        if (identity() != old.identity) { clear(); return }
        val ticket = ++generation; val cursor = if (more) old.cursor else null; val api = client()
        mutable.value = old.copy(loading = true, error = false, items = if (more) old.items else emptyList(), cursor = null, loaded = more && old.loaded,
            correctionsAvailable = more && old.correctionsAvailable, writeAvailable = more && old.writeAvailable, historyStatus = null, history = emptyList(), historyCursor = null, historyError = false, historyDetail = null)
        job = scope.launch {
            try {
                val page = api.ownFamily(old.identity.companyId, cursor)
                require(page.companyId == old.identity.companyId && page.personId == old.identity.personId && page.items.size <= 25)
                require(page.enabled || (page.items.isEmpty() && page.nextCursor == null))
                require(!more || page.enabled == old.enabled)
                require(page.items.all { it.personId == old.identity.personId && it.id.isNotBlank() && it.id.length <= 100 && it.version > 0 && it.createdAt >= 0 && it.name.isNotBlank() && it.relation in listOf("spouse", "child", "parent", "other") })
                require(page.items.map { it.id }.toSet().size == page.items.size && (!more || page.items.none { row -> old.items.any { it.id == row.id } }))
                require(page.nextCursor == null || page.items.lastOrNull()?.let { it.id == page.nextCursor.id && it.createdAt == page.nextCursor.createdAt } == true)
                // Do not start another request for an identity that changed while reading.
                if (!valid(ticket, old.identity)) return@launch
                val available = if (more) old.correctionsAvailable else if (page.enabled) try {
                    api.familyCorrectionAvailable(old.identity.companyId, old.identity.userId, old.identity.personId)
                } catch (e: ApiException) {
                    if (e.status == 401 || e.status == 403) throw e else false
                } catch (e: CancellationException) { throw e } catch (_: Exception) { false } else false
                if (!valid(ticket, old.identity)) return@launch
                val writable = if (more) old.writeAvailable else if (available && storage != null && !old.recoveryBlocked) try {
                    api.familyCorrectionWriteAvailable(old.identity.companyId, old.identity.userId, old.identity.personId)
                } catch (e: ApiException) {
                    if (e.status == 401 || e.status == 403) throw e else false
                } catch (e: CancellationException) { throw e } catch (_: Exception) { false } else false
                if (valid(ticket, old.identity)) mutable.value = mutable.value!!.copy(items = (if (more) old.items else emptyList()) + page.items, cursor = page.nextCursor, enabled = page.enabled, correctionsAvailable = available, writeAvailable = writable, loaded = true, loading = false)
            } catch (e: CancellationException) { throw e } catch (e: Exception) {
                if (valid(ticket, old.identity)) {
                    if (e is ApiException && e.status == 401) { clear(); unauthorized() }
                    else mutable.value = mutable.value!!.copy(items = emptyList(), cursor = null, loading = false, loaded = false, error = true)
                }
            } finally { if (generation == ticket && mutable.value?.identity == old.identity && identity() != old.identity) clear() }
        }
    }
    fun loadHistory(status: String, more: Boolean = false) {
        val old = mutable.value ?: return
        if (status !in setOf("pending", "closed") || old.loading || old.historyLoading || old.actionLoading || !old.correctionsAvailable || !old.enabled ||
            (more && (old.historyStatus != status || old.historyCursor == null))) return
        if (identity() != old.identity) { clear(); return }
        val ticket = ++generation; val api = client(); val cursor = if (more) old.historyCursor else null
        mutable.value = old.copy(historyStatus = status, history = if (more) old.history else emptyList(), historyCursor = null, historyLoading = true, historyError = false, historyDetail = null)
        job = scope.launch {
            try {
                val page = api.ownFamilyCorrections(old.identity.companyId, status, cursor)
                page.validate(old.identity.companyId, old.identity.personId, status, if (more) old.history else emptyList())
                if (valid(ticket, old.identity)) mutable.value = mutable.value!!.copy(history = (if (more) old.history else emptyList()) + page.items, historyCursor = page.nextCursor, historyLoading = false)
            } catch (e: CancellationException) { throw e } catch (e: Exception) {
                if (valid(ticket, old.identity)) {
                    if (e is ApiException && e.status == 401) { clear(); unauthorized() }
                    else if (e is ApiException && e.status in listOf(403, 404)) mutable.value = mutable.value!!.copy(items = emptyList(), cursor = null, enabled = false, loaded = false, correctionsAvailable = false, writeAvailable = false, history = emptyList(), historyCursor = null, historyLoading = false, historyError = true, error = true)
                    else mutable.value = mutable.value!!.copy(history = emptyList(), historyCursor = null, historyLoading = false, historyError = true)
                }
            } finally { if (generation == ticket && mutable.value?.identity == old.identity && identity() != old.identity) clear() }
        }
    }

    fun closeHistoryDetail() { mutable.value = mutable.value?.copy(historyDetail = null) }
    fun loadHistoryDetail(row: FamilyCorrectionRow) {
        val old = mutable.value ?: return
        if (old.loading || old.historyLoading || old.actionLoading || !old.correctionsAvailable || row !in old.history) return
        if (identity() != old.identity) { clear(); return }
        val ticket = ++generation; val api = client()
        mutable.value = old.copy(historyLoading = true, historyError = false, historyDetail = null)
        job = scope.launch {
            try {
                val detail = api.ownFamilyCorrectionDetail(old.identity.companyId, row.id)
                detail.validate(old.identity.companyId, old.identity.personId, old.identity.userId, row)
                if (valid(ticket, old.identity)) mutable.value = mutable.value!!.copy(historyDetail = detail, historyLoading = false)
            } catch (e: CancellationException) { throw e } catch (e: Exception) {
                if (valid(ticket, old.identity)) {
                    if (e is ApiException && e.status == 401) { clear(); unauthorized() }
                    else if (e is ApiException && e.status in listOf(403, 404)) mutable.value = mutable.value!!.copy(items = emptyList(), cursor = null, enabled = false, loaded = false, correctionsAvailable = false, writeAvailable = false, history = emptyList(), historyCursor = null, historyDetail = null, historyLoading = false, historyError = true, error = true)
                    else mutable.value = mutable.value!!.copy(historyDetail = null, historyLoading = false, historyError = true)
                }
            } finally { if (generation == ticket && mutable.value?.identity == old.identity && identity() != old.identity) clear() }
        }
    }

    internal fun startEdit(row: FamilyItem) {
        val s = mutable.value ?: return
        if (!s.writeAvailable || s.pending != null || s.recoveryBlocked || s.loading || s.historyLoading || s.actionLoading || row !in s.items) return
        if (identity() != s.identity) { clear(); return }
        editDraft = FamilyEditDraft(row)
    }
    internal fun closeEdit() { editDraft = null }
    internal fun submitDraft(draft: FamilyEditDraft): Boolean {
        val s = mutable.value ?: return false
        if (editDraft !== draft || draft.row !in s.items || !s.writeAvailable || s.pending != null || s.recoveryBlocked || s.loading || s.historyLoading || s.actionLoading) return false
        val fields = FamilyCorrectionFields(draft.name.trim(), draft.relation, draft.birthDate.takeIf { it.isNotBlank() })
        if (runCatching { fields.validate() }.isFailure || draft.reason.trim().length !in 1..500 ||
            (fields.name == draft.row.name && fields.relation == draft.row.relation && fields.birthDate == draft.row.birthDate)) return false
        val payload = buildJsonObject {
            put("memberId", draft.row.id); put("memberVersion", draft.row.version)
            put("proposed", buildJsonObject { put("name", fields.name); put("relation", fields.relation); fields.birthDate?.let { put("birthDate", it) } ?: put("birthDate", JsonNull) })
            put("reason", draft.reason.trim())
        }
        return beginWrite("submit", payload).also { if (it) editDraft = null }
    }
    internal fun startCancel() {
        val s = mutable.value ?: return; val detail = s.historyDetail ?: return
        if (!s.writeAvailable || s.pending != null || s.recoveryBlocked || s.loading || s.historyLoading || s.actionLoading || detail.status != "pending") return
        if (identity() != s.identity) { clear(); return }
        cancelDraft = FamilyCancelDraft(detail)
    }
    internal fun closeCancel() { cancelDraft = null }
    internal fun cancelCorrection(draft: FamilyCancelDraft): Boolean {
        val s = mutable.value ?: return false; val detail = s.historyDetail ?: return false
        if (cancelDraft !== draft || detail != draft.detail || !s.writeAvailable || s.pending != null || s.recoveryBlocked || s.loading || s.historyLoading || s.actionLoading || detail.status != "pending" || draft.reason.trim().length !in 1..500) return false
        return beginWrite("cancel", buildJsonObject { put("id", detail.id); put("version", detail.version); put("decision", "cancel"); put("reason", draft.reason.trim()) }).also { if (it) cancelDraft = null }
    }
    private fun beginWrite(operation: String, data: JsonObject): Boolean {
        val s = mutable.value ?: return false; val store = storage ?: return false
        if (identity() != s.identity) { clear(); return false }
        val marker = FamilyRecoveryMarker(operation, UUID.randomUUID().toString())
        val payload = JsonObject(data + ("idempotencyKey" to JsonPrimitive(marker.requestKey)))
        try {
            synchronized(store) {
                require(store.getStrict(journalKey(s.identity)) == null)
                store.putDurable(journalKey(s.identity), journalJson.encodeToString(marker))
            }
        }
        catch (_: Exception) { mutable.value = s.copy(actionNotice = "storage"); return false }
        pendingPayload = payload
        mutable.value = s.copy(pending = marker, canRetry = true, actionNotice = "uncertain", historyDetail = null)
        transmit()
        return true
    }
    fun transmit() {
        val s = mutable.value ?: return; val marker = s.pending ?: return; val payload = pendingPayload ?: return
        if (identity() != s.identity) { clear(); return }
        if (s.loading || s.historyLoading || s.actionLoading) return
        val ticket = ++generation; val api = client()
        mutable.value = s.copy(actionLoading = true, actionNotice = null)
        job = scope.launch {
            try {
                val result = api.familyCorrectionCommand(s.identity.companyId, if (marker.operation == "submit") "submit" else "decide", payload) as? JsonObject ?: error("invalid receipt")
                val id = (result["id"] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: error("invalid receipt")
                val version = (result["version"] as? JsonPrimitive)?.takeIf { !it.isString }?.intOrNull ?: error("invalid receipt")
                val expected = if (marker.operation == "submit") 1 else (payload["version"]?.jsonPrimitive?.int ?: error("invalid request")) + 1
                require(result.keys == setOf("id", "version") && id.isNotBlank() && id.length <= 100 && version == expected &&
                    (marker.operation != "cancel" || id == payload["id"]?.jsonPrimitive?.content))
                if (valid(ticket, s.identity)) finishConfirmed(s.identity)
            } catch (e: CancellationException) { throw e } catch (e: Exception) { handleActionFailure(ticket, s.identity, e) }
            finally { if (generation == ticket && mutable.value?.identity == s.identity && identity() != s.identity) clear() }
        }
    }
    fun recover() {
        val s = mutable.value ?: return; val marker = s.pending ?: return
        if (identity() != s.identity) { clear(); return }
        if (s.loading || s.historyLoading || s.actionLoading) return
        val ticket = ++generation; val api = client()
        mutable.value = s.copy(actionLoading = true, actionNotice = null)
        job = scope.launch {
            try {
                val result = api.familyCorrectionCommand(s.identity.companyId, "recover", buildJsonObject { put("operation", marker.operation); put("requestKey", marker.requestKey) }) as? JsonObject ?: error("invalid recovery")
                val outcome = (result["outcome"] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: error("invalid recovery")
                if (outcome == "unresolved") {
                    require(result.keys == setOf("outcome"))
                    if (valid(ticket, s.identity)) mutable.value = mutable.value!!.copy(actionLoading = false, actionNotice = "unresolved")
                } else {
                    val operation = (result["operation"] as? JsonPrimitive)?.takeIf { it.isString }?.content
                    val id = (result["requestId"] as? JsonPrimitive)?.takeIf { it.isString }?.content
                    val version = (result["version"] as? JsonPrimitive)?.takeIf { !it.isString }?.intOrNull
                    require(outcome == "confirmed" && result.keys == setOf("outcome", "operation", "requestId", "version") && operation == marker.operation && !id.isNullOrBlank() && id.length <= 100 && version != null && if (marker.operation == "submit") version == 1 else version >= 2)
                    if (valid(ticket, s.identity)) finishConfirmed(s.identity)
                }
            } catch (e: CancellationException) { throw e } catch (e: Exception) { handleActionFailure(ticket, s.identity, e) }
            finally { if (generation == ticket && mutable.value?.identity == s.identity && identity() != s.identity) clear() }
        }
    }
    private fun finishConfirmed(id: ContactIdentity) {
        val s = mutable.value ?: return
        try {
            val store = requireNotNull(storage)
            synchronized(store) {
                require(store.getStrict(journalKey(id)) == journalJson.encodeToString(requireNotNull(s.pending)))
                store.putDurable(journalKey(id), null)
            }
        }
        catch (_: Exception) { mutable.value = s.copy(actionLoading = false, actionNotice = "storage"); return }
        pendingPayload = null
        mutable.value = s.copy(pending = null, canRetry = false, actionLoading = false, actionNotice = "confirmed")
        refresh()
    }
    private fun handleActionFailure(ticket: Long, id: ContactIdentity, e: Exception) {
        if (!valid(ticket, id)) return
        if (e is ApiException && e.status == 401) { clear(); unauthorized(); return }
        val s = mutable.value ?: return
        if (e is ApiException && e.status in listOf(403, 404)) {
            pendingPayload = null; editDraft = null; cancelDraft = null
            mutable.value = s.copy(items = emptyList(), cursor = null, enabled = false, loaded = false, correctionsAvailable = false, writeAvailable = false, history = emptyList(), historyCursor = null, historyDetail = null, actionLoading = false, canRetry = false, error = true, actionNotice = "denied")
        } else mutable.value = s.copy(actionLoading = false, actionNotice = "uncertain")
    }
    fun dismissRecovery() {
        val s = mutable.value ?: return
        if (identity() != s.identity) { clear(); return }
        if (s.pending == null || s.actionLoading || s.loading || s.historyLoading) return
        try {
            val store = requireNotNull(storage)
            synchronized(store) {
                require(store.getStrict(journalKey(s.identity)) == journalJson.encodeToString(s.pending))
                store.putDurable(journalKey(s.identity), null)
            }
        }
        catch (_: Exception) { mutable.value = s.copy(actionNotice = "storage"); return }
        pendingPayload = null; mutable.value = s.copy(pending = null, canRetry = false, actionNotice = null)
    }

}
