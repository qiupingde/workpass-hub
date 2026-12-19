package com.workpasshub.android.ui.worklimit

import com.workpasshub.android.data.*
import com.workpasshub.android.data.worklimit.*
import com.workpasshub.android.data.timebatch.*
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import kotlinx.serialization.json.*
import java.util.UUID

enum class LimitView { USAGE, OPERATION, REQUESTS, EXCEPTION, TARGET }
data class WorkLimitState(
    val identity: LimitIdentity, val companyName: String, val view: LimitView,
    val configuration: LimitConfiguration? = null, val loading: Boolean = false, val error: String? = null,
    val message: String? = null, val unavailable: Boolean = false,
    val timesheetId: String? = null, val personId: String? = null, val usage: LimitUsage? = null,
    val operation: LimitOperation? = null, val preview: LimitPreview? = null, val evaluation: LimitEvaluation? = null,
    val exception: LimitException? = null, val evaluationId: String? = null, val exceptionId: String? = null, val requests: Page<LimitExceptionSummary> = Page(), val requestStatus: String = "",
    val evaluations:Page<LimitEvaluationSummary> = Page(), val showEvaluations:Boolean=false,
    val pending: PendingLimitRequest? = null, val target: Timesheet? = null, val returnView: LimitView? = null,
    val executionResult: JsonObject? = null, val warnings: List<LimitWarning> = emptyList(),
)

/** All decisions remain on the server. This controller never computes an aggregate or approves an exception. */
class WorkLimitController(
    private val scope: CoroutineScope, private val client: () -> WorkPassApi, private val bootstrap: () -> Bootstrap?,
    private val journal: LimitJournal, private val unauthorized: () -> Unit, private val accessDenied: () -> Unit = {},
    private val committed: (LimitOperation, JsonObject) -> Unit = { _, _ -> },
) {
    private val mutable = MutableStateFlow<WorkLimitState?>(null)
    val state = mutable.asStateFlow()
    private var generation = 0L
    private var job: Job? = null
    private fun identity() = bootstrap()?.let { LimitIdentity.from(client().server.toString(), it) }
    private fun valid(ticket: Long, id: LimitIdentity) = generation == ticket && mutable.value?.identity == id && identity() == id
    fun clear() { generation++; job?.cancel(); job = null; mutable.value = null }
    fun dismiss() { mutable.value = mutable.value?.copy(error = null, message = null) }
    private fun begin(view: LimitView): Boolean {
        val boot = bootstrap() ?: return false
        val id = identity() ?: return false
        clear(); mutable.value = WorkLimitState(id, boot.company!!.name, view)
        return true
    }
    private fun run(block: suspend (Long, LimitIdentity) -> Unit) {
        val old = mutable.value ?: return
        if (old.loading) return
        val ticket = ++generation
        mutable.value = old.copy(loading = true, error = null)
        job = scope.launch {
            try { block(ticket, old.identity) }
            catch (e: CancellationException) { throw e }
            catch (e: Exception) {
                if (valid(ticket, old.identity)) {
                    if (e is ApiException && e.status == 401) { clear(); unauthorized() }
                    else {
                        val denied = e is ApiException && e.status in listOf(403,404)
                        val current = mutable.value!!
                        // The HR API emits work_limit_source_changed; "source_changed" is the UI's normalized code.
                        val stale = e is ApiException && e.reasonCode in setOf("work_limit_source_changed", "source_changed")
                        val clean = if (denied) current.copy(configuration=null,usage=null,preview=null,evaluation=null,exception=null,requests=Page(),evaluations=Page(),target=null,operation=null,evaluationId=null,exceptionId=null,executionResult=null,warnings=emptyList(),pending=null,unavailable=true) else if(stale) current.copy(preview=null,evaluation=null,exception=null,target=null) else current
                        mutable.value = clean.copy(error=if(stale) "source_changed" else if(e is ApiException) e.reasonCode ?: e.message?.take(ApiException.MESSAGE_LIMIT) else if(e is java.io.IOException) "limit_network_error" else "limit_request_failed")
                        if (denied) accessDenied()
                    }
                }
            } finally {
                if (valid(ticket, old.identity)) mutable.value = mutable.value!!.copy(loading = false)
                else if (generation == ticket && mutable.value?.identity == old.identity && identity() != old.identity) { clear(); accessDenied() }
            }
        }
    }
    private suspend fun configuration(ticket: Long, id: LimitIdentity) {
        val config: LimitConfiguration = client().limitRead(id.companyId,"configuration")
        require(config.companyId == id.companyId && config.userId == id.userId) { "invalid_response" }
        val pending = withContext(Dispatchers.IO) { journal.read(id) }
        if(valid(ticket,id)) mutable.value = mutable.value!!.copy(configuration=config,pending=pending,unavailable=false)
    }
    fun openUsage(row: Timesheet) {
        if (!begin(LimitView.USAGE)) return
        mutable.value=mutable.value!!.copy(timesheetId=row.id,personId=row.personId)
        refresh()
    }
    fun openOperation(operation: LimitOperation, execute: Boolean = false) {
        operation.validate()
        if (!begin(LimitView.OPERATION)) return
        mutable.value=mutable.value!!.copy(operation=operation)
        run { ticket,id ->
            if(execute) {
                // Preserve old-server command compatibility: configuration is not required to execute existing operations.
                val pending=withContext(Dispatchers.IO){journal.read(id)}
                if(valid(ticket,id)) mutable.value=mutable.value!!.copy(pending=pending)
                if(pending==null) sendOriginal(ticket,id,operation,null,closeOnSuccess=true)
            } else { configuration(ticket,id); if(valid(ticket,id)&&mutable.value?.pending==null) readPreview(ticket,id,operation) }
        }
    }
    fun openRequests() {
        if("time.write" !in bootstrap()?.permissions.orEmpty() || !begin(LimitView.REQUESTS)) return
        requests()
    }
    private suspend fun readUsage(ticket:Long,id:LimitIdentity) {
        val s=mutable.value ?: return
        mutable.value=s.copy(usage=null)
        val usage:LimitUsage=client().limitRead(id.companyId,"usage",mapOf("timesheetId" to requireNotNull(s.timesheetId)))
        require(usage.companyId==id.companyId && usage.timesheetId==s.timesheetId && usage.personId==s.personId){"invalid_response"}
        if(valid(ticket,id))mutable.value=mutable.value!!.copy(usage=usage)
    }
    private suspend fun readPreview(ticket:Long,id:LimitIdentity,operation:LimitOperation) {
        require(mutable.value?.configuration?.canEvaluate==true){"limit_no_evaluation"}
        mutable.value=mutable.value!!.copy(preview=null,evaluation=null,exception=null,evaluationId=null,exceptionId=null,executionResult=null)
        val result=client().limitPreview(id.companyId,operation)
        require(result.companyId==id.companyId && result.operation.action==operation.action){"invalid_response"}
        result.operation.validate()
        if(valid(ticket,id)) mutable.value=mutable.value!!.copy(preview=result,operation=operation,view=LimitView.OPERATION)
    }
    fun preview()=run {ticket,id ->
        require(mutable.value?.pending==null){"limit_unknown_outcome"}
        val operation=requireNotNull(mutable.value?.operation)
        configuration(ticket,id)
        if(valid(ticket,id))readPreview(ticket,id,operation)
    }
    fun createEvaluation()=run {ticket,id ->
        val s=mutable.value!!
        require(s.preview?.canCreateEvaluation==true && s.configuration?.canEvaluate==true)
        val operation=requireNotNull(s.operation)
        val request=PendingLimitRequest(id,"api/hr/work-limits","evaluation.create",buildJsonObject {put("operation",limitJson.encodeToJsonElement(operation));put("idempotencyKey",key())},System.currentTimeMillis())
        val result=send(ticket,id,request) ?: return@run
        afterMutation(ticket,id,request,result)
    }
    private suspend fun readEvaluation(ticket:Long,id:LimitIdentity,evaluationId:String) {
        mutable.value=mutable.value!!.copy(evaluation=null,exception=null,evaluationId=evaluationId,exceptionId=null)
        val value:LimitEvaluation=client().limitRead(id.companyId,"evaluation",mapOf("id" to evaluationId))
        require(value.id==evaluationId && value.companyId==id.companyId){"invalid_response"};value.operation.validate()
        if(valid(ticket,id))mutable.value=mutable.value!!.copy(evaluation=value,preview=value.preview(),operation=value.operation,view=LimitView.OPERATION)
    }
    fun requestException(reason:String)=run {ticket,id ->
        val evaluation=requireNotNull(mutable.value!!.evaluation)
        require(evaluation.canRequestException && evaluation.sourceCurrent && "time.write" in id.permissions)
        require(reason.trim().isNotEmpty() && reason.trim().length<=1000){"limit_reason_required"}
        val request=PendingLimitRequest(id,"api/hr/work-limits","exception.request",buildJsonObject {put("evaluationId",evaluation.id);put("reason",reason.trim());put("idempotencyKey",key())},System.currentTimeMillis())
        val result=send(ticket,id,request) ?: return@run
        afterMutation(ticket,id,request,result)
    }
    fun requests(page:Int=1,status:String=mutable.value?.requestStatus.orEmpty())=run {ticket,id ->
        configuration(ticket,id)
        if(!valid(ticket,id))return@run
        mutable.value=mutable.value!!.copy(view=LimitView.REQUESTS,showEvaluations=false,requests=Page(page=page),exception=null,evaluation=null,evaluationId=null,exceptionId=null,preview=null,operation=null,target=null,requestStatus=status)
        var rows:Page<LimitExceptionSummary> =client().limitRead(id.companyId,"exceptions",mapOf("scope" to "mine","status" to status.ifBlank {null},"page" to "$page","pageSize" to "20"))
        val last=maxOf(1,(rows.total+rows.pageSize-1)/rows.pageSize.coerceAtLeast(1))
        if(page>last)rows=client().limitRead(id.companyId,"exceptions",mapOf("scope" to "mine","status" to status.ifBlank {null},"page" to "$last","pageSize" to "20"))
        require(rows.items.all {it.id.isNotBlank() && it.evaluationId.isNotBlank() && it.version>0 && it.targetCount in 1..10 && it.people.size<=3}){"invalid_response"}
        if(valid(ticket,id))mutable.value=mutable.value!!.copy(requests=rows)
    }
    fun evaluations(page:Int=1)=run {ticket,id ->
        configuration(ticket,id)
        if(!valid(ticket,id))return@run
        mutable.value=mutable.value!!.copy(view=LimitView.REQUESTS,showEvaluations=true,evaluations=Page(page=page),exception=null,evaluation=null,evaluationId=null,exceptionId=null,preview=null,operation=null,target=null)
        var rows:Page<LimitEvaluationSummary> =client().limitRead(id.companyId,"evaluations",mapOf("scope" to "mine","page" to "$page","pageSize" to "20"))
        val last=maxOf(1,(rows.total+rows.pageSize-1)/rows.pageSize.coerceAtLeast(1))
        if(page>last)rows=client().limitRead(id.companyId,"evaluations",mapOf("scope" to "mine","page" to "$last","pageSize" to "20"))
        require(rows.items.all{it.id.isNotBlank()&&it.targetCount in 1..10&&it.people.size<=3}){"invalid_response"}
        if(valid(ticket,id))mutable.value=mutable.value!!.copy(evaluations=rows)
    }
    fun evaluation(evaluationId:String)=run {ticket,id -> readEvaluation(ticket,id,evaluationId)}
    fun exception(exceptionId:String)=run {ticket,id -> readException(ticket,id,exceptionId)}
    private suspend fun readException(ticket:Long,id:LimitIdentity,exceptionId:String) {
        mutable.value=mutable.value!!.copy(exception=null,evaluation=null,preview=null,target=null,exceptionId=exceptionId,view=LimitView.EXCEPTION)
        val value:LimitException=client().limitRead(id.companyId,"exception",mapOf("id" to exceptionId))
        require(value.id==exceptionId && value.evaluationId==value.evaluation.id && value.evaluation.companyId==id.companyId){"invalid_response"}
        value.evaluation.operation.validate()
        if(valid(ticket,id))mutable.value=mutable.value!!.copy(exception=value,evaluation=value.evaluation,evaluationId=value.evaluationId,preview=value.evaluation.preview(),operation=value.evaluation.operation)
    }
    fun cancel(reason:String)=run {ticket,id ->
        val value=requireNotNull(mutable.value!!.exception)
        require(value.canCancel && reason.trim().isNotEmpty() && reason.trim().length<=1000){"limit_reason_required"}
        val request=PendingLimitRequest(id,"api/hr/work-limits","exception.cancel",buildJsonObject {put("id",value.id);put("version",value.version);put("reason",reason.trim());put("idempotencyKey",key())},System.currentTimeMillis())
        val result=send(ticket,id,request) ?: return@run
        afterMutation(ticket,id,request,result)
    }
    fun executeAuthorized()=run {ticket,id ->
        val value=requireNotNull(mutable.value!!.exception)
        require(value.mayExecute(id.userId) && mutable.value!!.executionResult?.get("outcome")?.jsonPrimitive?.contentOrNull!="blocked"){"limit_authorization_unavailable"}
        sendOriginal(ticket,id,value.evaluation.operation,requireNotNull(value.authorization),closeOnSuccess=false)
    }
    private suspend fun sendOriginal(ticket:Long,id:LimitIdentity,operation:LimitOperation,authorization:LimitAuthorization?,closeOnSuccess:Boolean) {
        operation.validate()
        val body=JsonObject(operation.data+buildJsonObject {put("idempotencyKey",key());authorization?.let {put("workLimitAuthorization",limitJson.encodeToJsonElement(it))}})
        val request=PendingLimitRequest(id,operation.endpoint,operation.endpointAction,body,System.currentTimeMillis())
        val result=send(ticket,id,request) ?: return
        finishOriginal(ticket,id,request,result,closeOnSuccess)
    }
    private fun validateResult(request:PendingLimitRequest,result:JsonObject) {
        limitWarnings(result).forEach {require(it.maxMinutes>=0&&it.previousMinutes>=0&&it.proposedMinutes>=0&&it.overByMinutes>=0){"invalid_response"}}
        if(request.endpoint=="api/hr/work-limits") {
            val mutation=limitJson.decodeFromJsonElement<LimitMutation>(result)
            require(mutation.id.isNotBlank()&&mutation.version>0){"invalid_response"}
            if(request.action=="exception.cancel")require(mutation.id==request.data.getValue("id").jsonPrimitive.content){"invalid_response"}
        } else if(request.endpoint=="api/hr/time-batches")validateBatchResult(request.action,request.data,result)
        else if(request.endpoint=="api/hr/attendance") {
            require(result["id"]?.jsonPrimitive?.contentOrNull==request.data["calculationId"]?.jsonPrimitive?.contentOrNull){"invalid_response"}
            val ids=result["ids"] as? JsonArray ?: error("invalid_response")
            require(ids.isNotEmpty() && ids.all {it.jsonPrimitive.content.isNotBlank()} && ids.distinct().size==ids.size){"invalid_response"}
        } else {
            val target=result["id"]?.jsonPrimitive?.contentOrNull
            require(!target.isNullOrBlank()){"invalid_response"}
            request.data["id"]?.jsonPrimitive?.contentOrNull?.let {require(target==it){"invalid_response"}}
        }
    }
    private suspend fun send(ticket:Long,id:LimitIdentity,request:PendingLimitRequest):JsonObject? {
        check(mutable.value?.pending==null){"limit_unknown_outcome"}
        withContext(Dispatchers.IO){journal.write(request)}
        if(!valid(ticket,id))return null
        mutable.value=mutable.value!!.copy(pending=request)
        return transport(ticket,id,request)
    }
    private suspend fun transport(ticket:Long,id:LimitIdentity,request:PendingLimitRequest,receipt:JsonObject?=null):JsonObject? {
        val result=try {receipt ?: client().replayLimitRequest(request).jsonObject}
        catch(e:ApiException) {
            // Contract guarantees these business failures did not commit this request. Never change its payload automatically.
            if(e.status in listOf(400,409,422) && e.message!="invalid_response" && valid(ticket,id)) {
                withContext(Dispatchers.IO){journal.clear(request)}
                mutable.value=mutable.value!!.copy(pending=null)
            }
            throw e
        }
        if(!valid(ticket,id))return null
        validateResult(request,result)
        withContext(Dispatchers.IO){journal.clear(request)}
        if(valid(ticket,id))mutable.value=mutable.value!!.copy(pending=null)
        return result
    }
    private suspend fun afterMutation(ticket:Long,id:LimitIdentity,request:PendingLimitRequest,result:JsonObject) {
        val target=result.getValue("id").jsonPrimitive.content
        when(request.action) {
            "evaluation.create" -> readEvaluation(ticket,id,target)
            "exception.request", "exception.cancel" -> readException(ticket,id,target)
            else -> error("invalid_response")
        }
    }
    private suspend fun finishOriginal(ticket:Long,id:LimitIdentity,request:PendingLimitRequest,result:JsonObject,closeOnSuccess:Boolean) {
        val action=when(request.endpoint){"api/hr/time-batches"->"batch.${request.action}";"api/hr/attendance"->"attendance.${request.action}";else->request.action}
        val operation=LimitOperation.from(action,request.data)
        val blocked=request.endpoint=="api/hr/time-batches"&&result["outcome"]?.jsonPrimitive?.content=="blocked"
        if(!valid(ticket,id))return
        val warnings=limitWarnings(result)
        mutable.value=mutable.value!!.copy(view=LimitView.OPERATION,operation=operation,executionResult=result,warnings=warnings,message=if(blocked)"limit_unit_blocked"else if(warnings.isNotEmpty())"limit_operation_warning"else"limit_operation_committed")
        if(!blocked)committed(operation,result)
        val authorization=request.data["workLimitAuthorization"]?.let {limitJson.decodeFromJsonElement<LimitAuthorization>(it)}
        if(authorization!=null && valid(ticket,id))readException(ticket,id,authorization.exceptionId)
        else if(closeOnSuccess && !blocked && warnings.isEmpty())clear()
    }
    fun recover()=run {ticket,id ->
        val pending=withContext(Dispatchers.IO){journal.read(id)} ?: return@run
        require(pending.identity==id)
        mutable.value=mutable.value!!.copy(pending=pending)
        // A not-found receipt is not failure: replay the exact persisted request under current server authorization.
        val receipt=if(pending.endpoint=="api/hr/work-limits") {
            val value:LimitReceipt=client().limitRead(id.companyId,"receipt",mapOf("requestKey" to pending.requestKey))
            if(value.found) {require(value.action==pending.action);limitJson.encodeToJsonElement(requireNotNull(value.result)).jsonObject} else null
        } else null
        val result=transport(ticket,id,pending,receipt) ?: return@run
        if(pending.endpoint=="api/hr/work-limits")afterMutation(ticket,id,pending,result)
        else finishOriginal(ticket,id,pending,result,closeOnSuccess=false)
    }
    fun refresh() {
        val current=mutable.value ?: return
        if(current.view==LimitView.OPERATION && current.executionResult!=null)return
        if(current.view==LimitView.REQUESTS) {if(current.showEvaluations)evaluations(current.evaluations.page)else requests(current.requests.page,current.requestStatus);return}
        run {ticket,id ->
        val s=mutable.value!!
        if(s.view==LimitView.USAGE) {mutable.value=s.copy(usage=null,configuration=null);configuration(ticket,id);if(valid(ticket,id))readUsage(ticket,id)}
        else if(s.view==LimitView.EXCEPTION&&s.exceptionId!=null)readException(ticket,id,s.exceptionId)
        else if(s.view==LimitView.OPERATION&&s.evaluationId!=null)readEvaluation(ticket,id,s.evaluationId)
        else if(s.view==LimitView.OPERATION&&s.operation!=null) {configuration(ticket,id);if(valid(ticket,id)&&mutable.value?.pending==null)readPreview(ticket,id,s.operation)}
        else if(s.view==LimitView.TARGET&&s.timesheetId!=null&&s.personId!=null)readTarget(ticket,id,s.timesheetId,s.personId)
        else configuration(ticket,id)
    }
    }
    fun openTarget(target:LimitTarget)=run {ticket,id ->
        val current=mutable.value!!
        val allowed=(current.evaluation?.targets ?: current.preview?.targets).orEmpty()
        require(target in allowed && target.timesheetId!=null)
        mutable.value=current.copy(returnView=current.view,view=LimitView.TARGET,target=null)
        readTarget(ticket,id,target.timesheetId,target.personId)
    }
    fun executedTargetIds():List<String> {
        val s=mutable.value ?: return emptyList();val result=s.executionResult ?: return emptyList()
        if(result["outcome"]?.jsonPrimitive?.contentOrNull=="blocked")return emptyList()
        return when(s.operation?.action) {
            "batch.unit.save","batch.unit.submit"->result["items"]?.jsonArray.orEmpty().map {it.jsonObject.getValue("timesheetId").jsonPrimitive.content}
            "attendance.drafts.create"->result["ids"]?.jsonArray.orEmpty().map {it.jsonPrimitive.content}
            else->listOfNotNull(result["id"]?.jsonPrimitive?.contentOrNull)
        }
    }
    fun openExecutedTarget(targetId:String)=run {ticket,id ->
        require(targetId in executedTargetIds())
        val s=mutable.value!!
        val person=s.preview?.targets?.singleOrNull{it.timesheetId==targetId}?.personId ?: s.operation?.data?.get("personId")?.jsonPrimitive?.contentOrNull
        mutable.value=s.copy(returnView=s.view,view=LimitView.TARGET,target=null)
        readTarget(ticket,id,targetId,person)
    }
    private suspend fun readTarget(ticket:Long,id:LimitIdentity,targetId:String,personId:String?) {
        mutable.value=mutable.value!!.copy(target=null,timesheetId=targetId,personId=personId)
        val row=client().conflictTimesheet(id.companyId,targetId) ?: throw ApiException("record_unavailable",404)
        require(row.id==targetId&&(personId==null||row.personId==personId)){"invalid_response"}
        if(valid(ticket,id))mutable.value=mutable.value!!.copy(target=row,personId=row.personId)
    }
    fun back() {
        val s=mutable.value ?: return
        if(s.loading)return
        if(s.view==LimitView.TARGET)mutable.value=s.copy(view=s.returnView ?: LimitView.OPERATION,target=null,returnView=null)
        else clear()
    }
    private fun key()=UUID.randomUUID().toString()
}
