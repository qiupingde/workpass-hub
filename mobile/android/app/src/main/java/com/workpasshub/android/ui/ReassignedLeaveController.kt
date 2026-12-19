package com.workpasshub.android.ui

import com.workpasshub.android.data.ApiException
import com.workpasshub.android.data.ReassignedLeavePage
import com.workpasshub.android.data.entitlement.EntitlementIdentity
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/** A failed capability lookup must remain visible so the reviewer can retry. */
internal fun showReassignedSection(state: ReassignedLeaveController.State?): Boolean =
    state != null && (state.available || state.problem != null)

/** Test-candidate only. Every request and displayed page is bound to the full current identity. */
class ReassignedLeaveController(
    private val scope: CoroutineScope,
    private val identity: () -> EntitlementIdentity?,
    private val available: suspend (String) -> Boolean,
    private val read: suspend (String, String, String?, String?) -> ReassignedLeavePage,
    private val review: suspend (String, String, Int, String, String) -> Unit,
    private val unauthorized: () -> Unit,
    private val committed: () -> Unit,
) {
    enum class Problem { READ, RESULT_UNKNOWN }
    data class State(
        val identity: EntitlementIdentity, val available: Boolean = false,
        val page: ReassignedLeavePage? = null, val cursor: String? = null,
        val requestId: String? = null,
        val previous: List<String?> = emptyList(), val loading: Boolean = false,
        val busy: Boolean = false, val problem: Problem? = null,
    )
    private val mutable = MutableStateFlow<State?>(null)
    val state = mutable.asStateFlow()
    private var generation = 0L
    private var job: Job? = null
    private fun valid(ticket: Long, id: EntitlementIdentity) = generation == ticket && mutable.value?.identity == id && identity() == id
    fun clear() { generation++; job?.cancel(); job = null; mutable.value = null }
    fun open(requestId: String? = null): Job? {
        if (requestId != null && requestId.length !in 1..100) return null
        val id = identity() ?: return null
        clear(); mutable.value = State(id, requestId = requestId)
        return refresh()
    }
    fun refresh(): Job? = load(null, emptyList())
    fun next(): Job? {
        val s = mutable.value ?: return null
        val cursor = s.page?.nextCursor ?: return null
        return load(cursor, s.previous + listOf(s.cursor))
    }
    fun previous(): Job? {
        val s = mutable.value ?: return null
        if (s.previous.isEmpty()) return null
        return load(s.previous.last(), s.previous.dropLast(1))
    }
    private fun load(cursor: String?, previous: List<String?>): Job? {
        val s = mutable.value ?: return null
        if (s.loading || s.busy) return null
        if (identity() != s.identity) { clear(); return null }
        val ticket = ++generation
        mutable.value = s.copy(page = null, loading = true, problem = null)
        job = scope.launch {
            var discovered = s.available
            try {
                val enabled = available(s.identity.companyId)
                discovered = enabled
                val page = if (enabled) read(s.identity.companyId, s.identity.userId, cursor, s.requestId) else null
                page?.validate(s.identity.userId)
                require(page?.nextCursor == null || page.nextCursor != cursor) { "invalid_response" }
                require(s.requestId == null || (page?.nextCursor == null && page?.items.orEmpty().all { it.id == s.requestId })) { "invalid_response" }
                if (valid(ticket, s.identity)) mutable.value = s.copy(available = enabled, page = page, cursor = cursor, previous = previous, loading = false, problem = null)
            } catch (e: CancellationException) { throw e } catch (e: Exception) {
                if (valid(ticket, s.identity)) {
                    if (e is ApiException && e.status == 401) { clear(); unauthorized() }
                    else mutable.value = s.copy(available = discovered, page = null, problem = Problem.READ)
                }
            } finally { if (generation == ticket && mutable.value?.identity == s.identity && identity() != s.identity) clear() }
        }
        return job
    }
    fun decide(id: String, version: Int, decision: String, reason: String): Job? {
        val s = mutable.value ?: return null
        if (s.loading || s.busy || !s.available || decision !in setOf("approved", "rejected") || reason.trim().length !in 1..1000) return null
        if (identity() != s.identity) { clear(); return null }
        if (s.page?.items?.none { it.id == id && it.version == version } != false) return null
        val ticket = ++generation
        mutable.value = s.copy(page = null, busy = true, problem = null)
        job = scope.launch {
            try {
                review(s.identity.companyId, id, version, decision, reason.trim())
                if (!valid(ticket, s.identity)) return@launch
                val enabled = available(s.identity.companyId)
                val page = if (enabled) read(s.identity.companyId, s.identity.userId, null, s.requestId) else null
                page?.validate(s.identity.userId)
                require(s.requestId == null || (page?.nextCursor == null && page?.items.orEmpty().all { it.id == s.requestId })) { "invalid_response" }
                if (valid(ticket, s.identity)) { mutable.value = s.copy(available = enabled, page = page, cursor = null, previous = emptyList(), loading = false, busy = false, problem = null); committed() }
            } catch (e: CancellationException) { throw e } catch (e: Exception) {
                if (valid(ticket, s.identity)) {
                    if (e is ApiException && e.status == 401) { clear(); unauthorized() }
                    else mutable.value = s.copy(page = null, busy = false, loading = false, problem = Problem.RESULT_UNKNOWN)
                }
            } finally { if (generation == ticket && mutable.value?.identity == s.identity && identity() != s.identity) clear() }
        }
        return job
    }
}
