package com.workpasshub.android.ui.timebatch

import com.workpasshub.android.data.*
import com.workpasshub.android.data.timebatch.*
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import kotlinx.serialization.json.*
import java.time.LocalDate
import java.time.ZoneId
import java.util.UUID

data class BatchViewState(
    val identity: BatchIdentity, val companyName: String, val date: String, val timezone: String = "Asia/Singapore",
    val configuration: BatchConfiguration? = null, val loading: Boolean = false, val error: String? = null, val message: String? = null,
    val batches: Page<TimeBatch> = Page(), val listStatus: String = "", val selecting: Boolean = false,
    val sites: Page<BatchSite> = Page(), val siteId: String = "", val people: Page<BatchPerson> = Page(), val search: String = "", val selection: BatchSelection = BatchSelection(),
    val batch: TimeBatch? = null, val items: Page<BatchItem> = Page(), val unitFilter: String? = null,
    val templateEditor: BatchEditor? = null, val overrideItem: BatchItem? = null, val overrideEditor: BatchEditor = BatchEditor(), val overrideFields: Set<String> = emptySet(),
    val target: Timesheet? = null, val targetUnit: String? = null, val unavailable: Boolean = false,
    val pending: PendingBatchCommand? = null, val lastUnit: BatchUnitResult? = null,
)

class TimeBatchController(
    private val scope:CoroutineScope, private val client:()->WorkPassApi, private val bootstrap:()->Bootstrap?,
    private val journal:BatchJournal, private val unauthorized:()->Unit,
) {
    var onWorkLimitOperation: ((com.workpasshub.android.data.worklimit.LimitOperation) -> Unit)? = null
    private val mutable=MutableStateFlow<BatchViewState?>(null)
    val state=mutable.asStateFlow()
    private var generation=0L
    private var job:Job?=null
    private fun identity():BatchIdentity? = bootstrap()?.let { b -> b.company?.let { BatchIdentity(client().server.toString(),b.user.id,it.id) } }
    private fun valid(ticket:Long,id:BatchIdentity)=ticket==generation && mutable.value?.identity==id && identity()==id
    fun clear(){generation++;job?.cancel();job=null;mutable.value=null}
    fun open(){
        val boot=bootstrap() ?: return
        if("time.write" !in boot.permissions)return
        val company=boot.company ?: return
        clear();mutable.value=BatchViewState(requireNotNull(identity()),company.name,LocalDate.now(ZoneId.of(company.timezone)).toString(),timezone=company.timezone)
        list()
    }
    private fun run(block:suspend(Long,BatchIdentity)->Unit){
        val old=mutable.value ?: return
        if(old.loading)return
        val ticket=++generation
        mutable.value=old.copy(loading=true,error=null)
        job=scope.launch {
            try { block(ticket,old.identity) }
            catch(e:CancellationException){throw e}
            catch(e:Exception){if(valid(ticket,old.identity)){
                val status=(e as? ApiException)?.status
                if(status==401){clear();unauthorized()}
                else {
                    val clean=if(status in listOf(403,404))mutable.value!!.copy(configuration=null,batches=Page(),sites=Page(),people=Page(),batch=null,items=Page(),target=null,targetUnit=null,overrideItem=null,overrideEditor=BatchEditor(),overrideFields=emptySet(),templateEditor=null,selection=BatchSelection(),lastUnit=null,selecting=false,unavailable=true)else mutable.value!!
                    mutable.value=clean.copy(error=if(e is ApiException)e.reasonCode ?: e.message?.take(ApiException.MESSAGE_LIMIT) else if(e is java.io.IOException)"batch_network_unknown" else e.message?.take(200) ?: "request_failed")
                }
            }} finally {if(valid(ticket,old.identity))mutable.value=mutable.value!!.copy(loading=false)}
        }
    }
    fun dismiss(){mutable.value=mutable.value?.copy(error=null,message=null,lastUnit=null)}
    fun list(page:Int=1,status:String=mutable.value?.listStatus.orEmpty())=run { ticket,id ->
        val config:BatchConfiguration=client().batchRead(id.companyId,"configuration")
        require(config.canCreate){"batch_no_permission"}
        val pending=withContext(Dispatchers.IO){journal.read(id)}
        val rows:Page<TimeBatch> =client().batchRead(id.companyId,"batches",mapOf("page" to "$page","pageSize" to "20","status" to status.ifBlank { null }))
        if(valid(ticket,id))mutable.value=mutable.value!!.copy(configuration=config,pending=pending,batches=rows,listStatus=status,selecting=false,batch=null,items=Page(),templateEditor=null,overrideItem=null,target=null,unavailable=false)
    }
    fun createScreen()=run {ticket,id ->
        val current=mutable.value!!
        val sites:Page<BatchSite> = client().batchRead(id.companyId,"sites",mapOf("date" to current.date,"pageSize" to "20"))
        if(valid(ticket,id))mutable.value=current.copy(loading=true,selecting=true,batch=null,sites=sites,siteId="",people=Page(),search="",selection=BatchSelection(),templateEditor=null,overrideItem=null,target=null)
    }
    fun date(value:String){
        if(runCatching { LocalDate.parse(value) }.isFailure)return
        mutable.value=mutable.value?.copy(date=value,siteId="",search="",selection=BatchSelection(),people=Page())
        createScreen()
    }
    fun sitesPage(page:Int)=run {ticket,id ->
        val result:Page<BatchSite> =client().batchRead(id.companyId,"sites",mapOf("date" to mutable.value!!.date,"page" to "$page","pageSize" to "20"))
        if(valid(ticket,id))mutable.value=mutable.value!!.copy(sites=result)
    }
    fun site(id:String){mutable.value=mutable.value?.copy(siteId=id,selection=BatchSelection(),search="",people=Page());people()}
    fun search(value:String){mutable.value=mutable.value?.copy(search=value,selection=BatchSelection(),people=Page());people()}
    fun people(page:Int=1)=run {ticket,id ->
        val s=mutable.value!!;if(s.siteId.isBlank())return@run
        val result:Page<BatchPerson> =client().batchRead(id.companyId,"people",mapOf("siteId" to s.siteId,"date" to s.date,"search" to s.search,"page" to "$page","pageSize" to "20"))
        if(valid(ticket,id))mutable.value=mutable.value!!.copy(people=result)
    }
    fun selectPerson(id:String){mutable.value=mutable.value?.let {it.copy(selection=it.selection.toggle(id))}}
    fun selectAll(all:Boolean){mutable.value=mutable.value?.copy(selection=BatchSelection(allMatching=all))}
    private suspend fun send(ticket:Long,id:BatchIdentity,action:String,data:JsonObject):JsonObject? {
        check(mutable.value?.pending==null){"batch_unknown_outcome"}
        val pending=PendingBatchCommand(id,action,data,System.currentTimeMillis())
        withContext(Dispatchers.IO){journal.write(pending)}
        if(!valid(ticket,id))return null
        mutable.value=mutable.value!!.copy(pending=pending)
        val result=try {client().batchCommand(id.companyId,action,data)}catch(e:ApiException){
            // Contract: these definitive 4xx responses have no committed receipt or target mutation.
            if(e.status in listOf(400,409,422) && valid(ticket,id)){
                withContext(Dispatchers.IO){journal.clear(pending)}
                mutable.value=mutable.value!!.copy(pending=null)
                if(e.status==409)data["id"]?.jsonPrimitive?.contentOrNull?.let { read(ticket,id,it) }
            }
            throw e
        }
        if(!valid(ticket,id))return null
        validateBatchResult(action,data,result)
        withContext(Dispatchers.IO){journal.clear(pending)}
        if(valid(ticket,id))mutable.value=mutable.value!!.copy(pending=null)
        return result
    }
    private fun key()=UUID.randomUUID().toString()
    fun create()=run {ticket,id ->
        val s=mutable.value!!
        require(s.selection.count(s.people.total) in 1..(s.configuration?.limits?.maxPeople ?: 0)){"batch_selection_required"}
        val result=send(ticket,id,"batch.create",buildJsonObject { put("siteId",s.siteId);put("date",s.date);put("selection",s.selection.fields(s.search));put("template",JsonNull);put("idempotencyKey",key()) }) ?: return@run
        read(ticket,id,result.getValue("id").jsonPrimitive.content)
    }
    fun detail(id:String)=run {ticket,identity ->read(ticket,identity,id)}
    private suspend fun read(ticket:Long,id:BatchIdentity,batchId:String,page:Int=1,unit:String?=null){
        val batch:TimeBatch=client().batchRead(id.companyId,"batch",mapOf("id" to batchId))
        val rows:Page<BatchItem> = client().batchRead(id.companyId,"items",mapOf("id" to batchId,"page" to "$page","pageSize" to "20","unitId" to unit))
        if(valid(ticket,id))mutable.value=mutable.value!!.copy(batch=batch,items=rows,unitFilter=unit,selecting=false,templateEditor=null,overrideItem=null,target=null,targetUnit=null,unavailable=false)
    }
    fun items(page:Int=1,unit:String?=mutable.value?.unitFilter)=run{ticket,id ->val batch=mutable.value!!.batch ?: return@run;read(ticket,id,batch.id,page,unit)}
    fun editTemplate(){val s=mutable.value ?: return;if(s.batch?.canEdit==true)mutable.value=s.copy(templateEditor=BatchEditor.from(s.batch.template))}
    fun template(value:BatchEditor){mutable.value=mutable.value?.copy(templateEditor=value)}
    fun closeEditor(){mutable.value=mutable.value?.copy(templateEditor=null,overrideItem=null)}
    fun saveTemplate()=run{ticket,id ->
        val s=mutable.value!!;val batch=requireNotNull(s.batch);val editor=requireNotNull(s.templateEditor)
        val template=if(editor.empty)null else editor.template()
        send(ticket,id,"batch.update",buildJsonObject{put("id",batch.id);put("version",batch.version);put("template",template?.fields() ?: JsonNull);put("idempotencyKey",key())}) ?: return@run
        read(ticket,id,batch.id,s.items.page,s.unitFilter)
    }
    fun editItem(item:BatchItem){if(item.available && item.canEdit)mutable.value=mutable.value?.copy(overrideItem=item,overrideEditor=BatchEditor.from(item.effective),overrideFields=item.override?.keys ?: emptySet())}
    fun itemEditor(editor:BatchEditor){mutable.value=mutable.value?.copy(overrideEditor=editor)}
    fun overrideField(name:String){mutable.value=mutable.value?.let {it.copy(overrideFields=if(name in it.overrideFields)it.overrideFields-name else it.overrideFields+name)}}
    private fun overrideData(s:BatchViewState):JsonObject=buildJsonObject {
        val editor=s.overrideEditor
        s.overrideFields.forEach { field -> when(field){
            "startTime"->put(field,editor.start.ifBlank { null })
            "endTime"->put(field,editor.end.ifBlank { null })
            "remark"->put(field,editor.remark)
            else->{val value=when(field){"breakMinutes"->editor.breaks;"normalMinutes"->editor.normal;"otMinutes"->editor.overtime;else->error("invalid_response")};val number=value.toIntOrNull();require(number!=null && number in 0..1440){"batch_invalid_minutes"};put(field,number)}
        }}
    }
    fun saveOverride(clear:Boolean=false)=run {ticket,id ->
        val s=mutable.value!!;val batch=requireNotNull(s.batch);val item=requireNotNull(s.overrideItem)
        send(ticket,id,"batch.update",buildJsonObject{put("id",batch.id);put("version",batch.version);put("items",buildJsonArray {add(buildJsonObject {put("itemId",item.itemId);put("version",item.version);put("override",if(clear)buildJsonObject{}else overrideData(s))})});put("idempotencyKey",key())}) ?: return@run
        read(ticket,id,batch.id,s.items.page,s.unitFilter)
    }
    fun exclude(item:BatchItem)=run {ticket,id ->
        require(item.canExclude);val s=mutable.value!!;val batch=requireNotNull(s.batch)
        send(ticket,id,"batch.update",buildJsonObject{put("id",batch.id);put("version",batch.version);put("items",buildJsonArray{add(buildJsonObject{put("itemId",item.itemId);put("version",item.version);put("excluded",!item.excluded)})});put("idempotencyKey",key())}) ?: return@run
        read(ticket,id,batch.id,s.items.page,s.unitFilter)
    }
    fun preview(restart:Boolean=false)=run {ticket,id ->
        var first=true;var count=0
        do {
            val batch=mutable.value!!.batch ?: return@run
            require(batch.canPreview){"batch_preview_unavailable"}
            val result=send(ticket,id,"batch.preview",buildJsonObject {put("id",batch.id);put("version",batch.version);if(first&&restart)put("restart",true);put("idempotencyKey",key())}) ?: return@run
            read(ticket,id,result.getValue("id").jsonPrimitive.content)
            first=false;count++
            check(count<=101){"batch_preview_incomplete"}
        }while(valid(ticket,id)&&mutable.value?.batch?.previewComplete==false)
    }
    fun execute(unit:BatchUnit,stage:String)=run{ticket,id ->
        val batch=requireNotNull(mutable.value!!.batch)
        require(stage in listOf("save","submit","refresh"))
        require(when(stage){"save"->unit.canSave;"submit"->unit.canSubmit;else->unit.canRefresh})
        val result=send(ticket,id,"unit.$stage",buildJsonObject {put("id",batch.id);put("version",batch.version);put("unitId",unit.id);put("unitRevision",unit.revision);put("expectedInputHash",unit.inputHash);put("idempotencyKey",key())}) ?: return@run
        val outcome=batchJson.decodeFromJsonElement<BatchUnitResult>(result)
        require(outcome.outcome in listOf("committed","replayed","blocked")){"invalid_response"}
        read(ticket,id,batch.id)
        if(valid(ticket,id))mutable.value=mutable.value!!.copy(lastUnit=outcome)
    }
    fun inspectLimits(unit:BatchUnit,stage:String)=run {ticket,id ->
        val s=mutable.value!!;val prior=requireNotNull(s.batch)
        require(s.pending==null && unit in prior.units && stage in listOf("save","submit"))
        // A blocked unit response can advance header.version. Explicit re-evaluation starts with an exact current read.
        read(ticket,id,prior.id,s.items.page,s.unitFilter)
        if(!valid(ticket,id))return@run
        val batch=requireNotNull(mutable.value!!.batch)
        val current=batch.units.singleOrNull {it.id==unit.id} ?: throw ApiException("record_unavailable",404)
        onWorkLimitOperation?.invoke(com.workpasshub.android.data.worklimit.LimitOperation.from("batch.unit.$stage",buildJsonObject {put("id",batch.id);put("version",batch.version);put("unitId",current.id);put("unitRevision",current.revision);put("expectedInputHash",current.inputHash)}))
    }
    fun cancel(reason:String)=run {ticket,id ->
        val batch=requireNotNull(mutable.value!!.batch);require(batch.canCancel && reason.isNotBlank())
        send(ticket,id,"batch.cancel",buildJsonObject {put("id",batch.id);put("version",batch.version);put("reason",reason);put("idempotencyKey",key())}) ?: return@run
        read(ticket,id,batch.id)
    }
    fun recover()=run {ticket,id ->
        val pending=withContext(Dispatchers.IO){journal.read(id)} ?: return@run
        val config:BatchConfiguration=client().batchRead(id.companyId,"configuration");require(config.canCreate){"batch_no_permission"}
        val receipt:BatchReceipt=client().batchRead(id.companyId,"receipt",mapOf("requestKey" to pending.requestKey))
        val result=try{if(receipt.found){require(receipt.action==pending.action);requireNotNull(receipt.result)}else client().batchCommand(id.companyId,pending.action,pending.data)}catch(e:ApiException){
            if(e.status in listOf(400,409,422)&&valid(ticket,id)){
                withContext(Dispatchers.IO){journal.clear(pending)};mutable.value=mutable.value!!.copy(pending=null)
                pending.data["id"]?.jsonPrimitive?.contentOrNull?.let {read(ticket,id,it)}
            }
            throw e
        }
        if(!valid(ticket,id))return@run
        validateBatchResult(pending.action,pending.data,result)
        withContext(Dispatchers.IO){journal.clear(pending)}
        mutable.value=mutable.value!!.copy(pending=null)
        read(ticket,id,result.getValue("id").jsonPrimitive.content)
        if(valid(ticket,id)&&pending.action.startsWith("unit."))mutable.value=mutable.value!!.copy(lastUnit=batchJson.decodeFromJsonElement<BatchUnitResult>(result))
    }
    fun openTarget(item:BatchItem)=run {ticket,id ->
        val target=item.target ?: return@run;require(item.available&&target.canOpenRecord)
        mutable.value=mutable.value!!.copy(target=null,targetUnit=item.unitId)
        val record=client().conflictTimesheet(id.companyId,target.id)
        if(valid(ticket,id))mutable.value=mutable.value!!.copy(target=record,unavailable=record==null)
    }
    fun closeTarget(){mutable.value=mutable.value?.copy(target=null,targetUnit=null,unavailable=false)}
}
