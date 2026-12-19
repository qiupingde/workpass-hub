package com.workpasshub.android.ui.profile

import com.workpasshub.android.data.*
import com.workpasshub.android.data.profile.*
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*

/** Read-only, identity-bound state. History is not saved to device storage. */
class WorkHistoryController(private val scope: CoroutineScope, private val client: () -> WorkPassApi,
    private val bootstrap: () -> Bootstrap?, private val unauthorized: () -> Unit) {
    data class State(val identity: ContactIdentity, val items: List<WorkHistoryItem> = emptyList(), val cursor: ContactCursor? = null,
        val loading: Boolean = false, val loaded: Boolean = false, val error: Boolean = false)
    private val mutable = MutableStateFlow<State?>(null)
    val state = mutable.asStateFlow()
    private var generation = 0L
    private var job: Job? = null
    private fun identity(): ContactIdentity? {
        val b = bootstrap() ?: return null; val company = b.company ?: return null; val member = b.membership ?: return null
        val person = member.personId ?: return null
        if ("self.read" !in b.permissions) return null
        return ContactIdentity(client().server.toString(), b.user.id, company.id, person, member, b.permissions.sorted())
    }
    private fun valid(ticket: Long, id: ContactIdentity) = generation == ticket && mutable.value?.identity == id && identity() == id
    fun clear() { generation++; job?.cancel(); job = null; mutable.value = null }
    fun open() { val id = identity() ?: return; clear(); mutable.value = State(id); refresh() }
    fun refresh(more: Boolean = false) {
        val old = mutable.value ?: return
        if (old.loading || (more && old.cursor == null)) return
        if (identity() != old.identity) { clear(); return }
        val ticket = ++generation; val cursor = if (more) old.cursor else null; val api = client()
        mutable.value = old.copy(loading = true, error = false, items = if (more) old.items else emptyList(), cursor = null, loaded = more && old.loaded)
        job = scope.launch {
            try {
                val page = api.ownWorkHistory(old.identity.companyId, cursor)
                require(page.companyId == old.identity.companyId && page.personId == old.identity.personId && page.items.size <= 25)
                require(page.items.all { it.id.isNotBlank() && it.id.length <= 100 && it.createdAt >= 0 && it.title.isNotBlank() })
                require(page.items.map { it.id }.toSet().size == page.items.size && (!more || page.items.none { row -> old.items.any { it.id == row.id } }))
                require(page.nextCursor == null || page.items.lastOrNull()?.let { it.id == page.nextCursor.id && it.createdAt == page.nextCursor.createdAt } == true)
                if (valid(ticket, old.identity)) mutable.value = mutable.value!!.copy(items = (if (more) old.items else emptyList()) + page.items, cursor = page.nextCursor, loaded = true, loading = false)
            } catch (e: CancellationException) { throw e } catch (e: Exception) {
                if (valid(ticket, old.identity)) {
                    if (e is ApiException && e.status == 401) { clear(); unauthorized() }
                    else mutable.value = mutable.value!!.copy(items = emptyList(), cursor = null, loading = false, loaded = false, error = true)
                }
            } finally { if (generation == ticket && mutable.value?.identity == old.identity && identity() != old.identity) clear() }
        }
    }
}
