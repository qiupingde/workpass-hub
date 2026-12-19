package com.workpasshub.android.ui.profile

import com.workpasshub.android.data.ApiException
import com.workpasshub.android.data.Bootstrap
import com.workpasshub.android.data.WorkPassApi
import com.workpasshub.android.data.profile.OwnOrganization
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*

/** Tenant, user and membership changes retire all in-flight and displayed data. */
class OwnOrganizationController(private val scope: CoroutineScope, private val client: () -> WorkPassApi,
    private val bootstrap: () -> Bootstrap?, private val unauthorized: () -> Unit) {
    data class State(val identity: ContactIdentity, val data: OwnOrganization? = null, val loading: Boolean = false, val error: Boolean = false)
    private val mutable = MutableStateFlow<State?>(null)
    val state = mutable.asStateFlow()
    private var generation = 0L
    private var job: Job? = null
    private fun identity(): ContactIdentity? {
        val b = bootstrap() ?: return null; val company = b.company ?: return null; val member = b.membership ?: return null
        val person = member.personId ?: return null
        if ("self.read" !in b.permissions || !b.capabilities.canReadOwnOrganization) return null
        return ContactIdentity(client().server.toString(), b.user.id, company.id, person, member, b.permissions.sorted())
    }
    private fun valid(ticket: Long, id: ContactIdentity) = generation == ticket && mutable.value?.identity == id && identity() == id
    fun clear() { generation++; job?.cancel(); job = null; mutable.value = null }
    fun open() { val id = identity() ?: return; clear(); mutable.value = State(id); refresh() }
    fun refresh() {
        val old = mutable.value ?: return
        if (old.loading) return
        if (identity() != old.identity) { clear(); return }
        val ticket = ++generation; val api = client()
        mutable.value = old.copy(data = null, loading = true, error = false)
        job = scope.launch {
            try {
                val result = api.ownOrganization(old.identity.companyId)
                require(result.companyId == old.identity.companyId && result.personId == old.identity.personId && result.groups.size <= 50)
                val units = listOfNotNull(result.department, result.position) + result.groups
                require(units.all { it.name.isNotBlank() && it.name.length <= 120 && it.nameTranslations.size <= 8 && it.nameTranslations.all { (k, v) -> k in setOf("en", "zh", "bn", "ms", "th", "hi", "my", "ta") && v.isNotBlank() && v.length <= 120 } })
                if (valid(ticket, old.identity)) mutable.value = mutable.value!!.copy(data = result, loading = false)
            } catch (e: CancellationException) { throw e } catch (e: Exception) {
                if (valid(ticket, old.identity)) {
                    if (e is ApiException && e.status == 401) { clear(); unauthorized() }
                    else mutable.value = mutable.value!!.copy(data = null, loading = false, error = true)
                }
            } finally { if (generation == ticket && mutable.value?.identity == old.identity && identity() != old.identity) clear() }
        }
    }
}
