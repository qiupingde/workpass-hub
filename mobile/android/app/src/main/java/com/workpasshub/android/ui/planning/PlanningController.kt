package com.workpasshub.android.ui.planning

import com.workpasshub.android.data.*
import com.workpasshub.android.data.planning.*
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*

data class PlanningIdentity(val server: String, val user: String, val company: String, val membership: Membership?, val permissions: List<String>)
enum class PlanningView { CURRENT, RUNS, RUN, SOURCE }
data class PlanningSourceTarget(val date: String, val type: String, val id: String)
data class PlanningState(
    val identity: PlanningIdentity, val companyName: String, val personId: String, val startOn: String, val endOn: String,
    val view: PlanningView = PlanningView.CURRENT, val configuration: PlanningConfiguration? = null,
    val forecast: PlanningForecast? = null, val runs: Page<PlanningPublishedRunSummary> = Page(), val runId: String? = null,
    val run: PlanningPublishedRun? = null, val choice: PlanningChoice? = null, val source: RosterSourceDetail? = null, val sourceTarget: PlanningSourceTarget? = null,
    val loading: Boolean = false, val error: String? = null, val unavailable: Boolean = false, val unsupported: Boolean = false,
)

/** Read-only personal projections. Never requests the HR candidate, qualification or unpublished-run endpoints. */
class PlanningController(
    private val scope: CoroutineScope, private val client: () -> WorkPassApi, private val bootstrap: () -> Bootstrap?,
    private val unauthorized: () -> Unit, private val accessDenied: () -> Unit = {},
) {
    private val mutable = MutableStateFlow<PlanningState?>(null)
    val state = mutable.asStateFlow()
    private var generation = 0L
    private var job: Job? = null
    private fun identity() = bootstrap()?.let { b -> b.company?.let { PlanningIdentity(client().server.toString(), b.user.id, it.id, b.membership, b.permissions.sorted()) } }
    private fun valid(ticket: Long, id: PlanningIdentity) = generation == ticket && mutable.value?.identity == id && identity() == id
    fun clear() { generation++; job?.cancel(); job = null; mutable.value = null }
    fun dismissError() { mutable.value = mutable.value?.copy(error = null) }
    private fun empty(s: PlanningState) = s.copy(configuration = null, forecast = null, runs = Page(page = s.runs.page), run = null, choice = null, source = null)
    private fun request(block: suspend (Long, PlanningIdentity) -> Unit) {
        val before = mutable.value ?: return
        val ticket = ++generation; job?.cancel(); mutable.value = before.copy(loading = true, error = null, unavailable = false, unsupported = false)
        job = scope.launch {
            try { block(ticket, before.identity) }
            catch (e: CancellationException) { throw e }
            catch (e: Exception) {
                if (valid(ticket, before.identity)) {
                    if (e is ApiException && e.status == 401) { clear(); unauthorized() }
                    else {
                        val denied = e is ApiException && e.status in listOf(403,404)
                        val unsupported = e is ApiException && e.message == "planning_unsupported"
                        mutable.value = empty(mutable.value!!).copy(unavailable = denied && !unsupported, unsupported = unsupported,
                            error = when { unsupported -> "unsupported"; denied -> "unavailable"; e is java.io.IOException -> "network_error"; e.message == "invalid_response" -> "invalid_response"; else -> "request_failed" })
                        if (denied && !unsupported) accessDenied()
                    }
                }
            } finally {
                if (valid(ticket, before.identity)) mutable.value = mutable.value!!.copy(loading = false)
                else if (generation == ticket && mutable.value?.identity == before.identity) { clear(); accessDenied() }
            }
        }
    }
    private suspend fun configuration(ticket: Long, id: PlanningIdentity): Boolean {
        val config = try { client().planningConfiguration(id.company) } catch(e: ApiException) { if (e.status == 404) throw ApiException("planning_unsupported",404); throw e }
        if (!valid(ticket,id)) return false
        require(config.companyId == id.company && config.userId == id.user && config.personId == id.membership?.personId && config.measurementBasis == "local_clock_minutes" && config.limits.maxRangeDays > 0 && config.limits.maxPageSize > 0) { "invalid_response" }
        if (mutable.value!!.personId != config.personId && !config.canReadTeam) throw ApiException("unavailable",403)
        mutable.value = mutable.value!!.copy(configuration = config)
        return true
    }
    fun open(person: String, start: String, end: String) {
        val b = bootstrap() ?: return; val id = identity() ?: return
        if (person.isBlank() || !planningRange(start,end)) return
        clear(); mutable.value = PlanningState(id,b.company!!.name,person,start,end); current()
    }
    fun range(start: String, end: String) {
        val s = mutable.value ?: return
        if (!planningRange(start,end,s.configuration?.limits?.maxRangeDays ?: 31)) { mutable.value = s.copy(error = "invalid_range"); return }
        mutable.value = empty(s).copy(startOn=start,endOn=end,runId=null,sourceTarget=null,view=PlanningView.CURRENT); current()
    }
    fun current() {
        val s = mutable.value ?: return
        mutable.value = empty(s).copy(view=PlanningView.CURRENT,runId=null,sourceTarget=null)
        request { ticket,id ->
            if (!configuration(ticket,id)) return@request
            val value = client().planningForecast(id.company,s.personId,s.startOn,s.endOn)
            value.validate(s.personId,s.startOn,s.endOn,false)
            if(valid(ticket,id)) mutable.value = mutable.value!!.copy(forecast=value)
        }
    }
    fun published(page: Int = 1) {
        val s = mutable.value ?: return
        if(page < 1) return
        mutable.value = empty(s).copy(view=PlanningView.RUNS,runId=null,sourceTarget=null,runs=Page(page=page))
        request { ticket,id ->
            if (!configuration(ticket,id)) return@request
            var value = client().planningPublishedRuns(id.company,s.personId,s.startOn,s.endOn,page); validatePage(value,s.personId)
            val last=maxOf(1,(value.total+value.pageSize-1)/value.pageSize)
            if(page>last){ value=client().planningPublishedRuns(id.company,s.personId,s.startOn,s.endOn,last); validatePage(value,s.personId) }
            if(valid(ticket,id)) mutable.value=mutable.value!!.copy(runs=value)
        }
    }
    private fun validatePage(value: Page<PlanningPublishedRunSummary>, person: String) {
        require(value.page>0 && value.pageSize in 1..50 && value.total>=0 && value.items.size<=value.pageSize) { "invalid_response" }
        require(value.items.all { it.id.isNotBlank() && it.personId==person && it.publishedAt>0 && planningRange(it.startOn,it.endOn) }) { "invalid_response" }
    }
    fun openRun(row: PlanningPublishedRunSummary) {
        val s=mutable.value ?: return
        if(s.runs.items.none { it == row }) return
        mutable.value=s.copy(runId=row.id); readRun()
    }
    /** Optional provenance is a known exact run reference, not permission to open the HR plan. */
    fun openPublished(person: String, date: String, runId: String) {
        val b=bootstrap() ?: return; val id=identity() ?: return
        if(person.isBlank() || runId.isBlank() || !planningRange(date,date)) return
        clear(); mutable.value=PlanningState(id,b.company!!.name,person,date,date,runId=runId); readRun()
    }
    private fun readRun() {
        val s=mutable.value ?: return; val runId=s.runId ?: return
        mutable.value=s.copy(view=PlanningView.RUN,forecast=null,run=null,choice=null,source=null,sourceTarget=null)
        request { ticket,id ->
            if(!configuration(ticket,id)) return@request
            val value=client().planningPublishedRun(id.company,s.personId,runId); value.validate(s.personId,runId)
            if(valid(ticket,id)) mutable.value=mutable.value!!.copy(run=value)
        }
    }
    fun source(choice: PlanningChoice) {
        val s=mutable.value ?: return
        if(choice.exactSource == null || s.run?.choices?.none { it==choice } != false) return
        val ref=choice.exactSource!!
        mutable.value=s.copy(choice=choice,view=PlanningView.SOURCE,source=null,sourceTarget=PlanningSourceTarget(choice.businessDate,ref.recordType,ref.id)); readSource()
    }
    private fun readSource() {
        val s=mutable.value ?: return; val ref=s.sourceTarget ?: return
        mutable.value=s.copy(source=null)
        request { ticket,id ->
            val value=client().rosterSource(id.company,s.personId,ref.date,ref.type,ref.id)
            require(value.personId==s.personId && value.businessDate==ref.date && value.source.recordType==ref.type && value.source.id==ref.id) { "invalid_response" }
            if(valid(ticket,id)) mutable.value=mutable.value!!.copy(source=value)
        }
    }
    fun refresh() { when(mutable.value?.view) { PlanningView.CURRENT -> current(); PlanningView.RUNS -> published(mutable.value!!.runs.page); PlanningView.RUN -> readRun(); PlanningView.SOURCE -> readSource(); null -> {} } }
    fun back() {
        when(mutable.value?.view){ PlanningView.SOURCE -> readRun(); PlanningView.RUN -> published(mutable.value!!.runs.page); PlanningView.RUNS -> current(); else -> clear() }
    }
}
