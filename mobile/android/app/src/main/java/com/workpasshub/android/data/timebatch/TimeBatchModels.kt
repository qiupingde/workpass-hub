package com.workpasshub.android.data.timebatch

import com.workpasshub.android.data.Page
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.*

val batchJson = Json { ignoreUnknownKeys = true; encodeDefaults = true }
@Serializable data class BatchLimits(val maxPeople: Int = 1000, val unitSize: Int = 10, val pageSize: Int = 50, val previewPageSize: Int = 50, val maxItemUpdates: Int = 50)
@Serializable data class BatchConfiguration(val canCreate: Boolean = false, val canManageCompany: Boolean = false, val limits: BatchLimits = BatchLimits())
@Serializable data class BatchSite(val id: String, val name: String)
@Serializable data class BatchPerson(val id: String, val name: String, val personCode: String, val personnelStatus: String)
@Serializable data class BatchTemplate(val startTime: String?, val endTime: String?, val breakMinutes: Int, val normalMinutes: Int, val otMinutes: Int, val remark: String)
@Serializable data class BatchIssue(val code: String, val severity: String, val message: String, val retryable: Boolean = false)
@Serializable data class BatchTarget(val id: String, val version: Int, val status: String, val canOpenRecord: Boolean = false)
@Serializable data class BatchItem(val itemId: String, val ordinal: Int, val unitId: String, val version: Int, val available: Boolean, val excluded: Boolean = false,
    val personId: String? = null, val personName: String? = null, val personCode: String? = null,
    val override: JsonObject? = null, val effective: BatchTemplate? = null, val status: String, val issues: List<BatchIssue> = emptyList(),
    val target: BatchTarget? = null, val canEdit: Boolean = false, val canExclude: Boolean = false)
@Serializable data class BatchUnit(val id: String, val revision: Int, val inputHash: String, val itemCount: Int, val includedCount: Int, val savedCount: Int, val submittedCount: Int,
    val status: String, val errorCount: Int, val warningCount: Int, val canSave: Boolean, val canSubmit: Boolean, val canRefresh: Boolean)
@Serializable data class TimeBatch(val id: String, val version: Int, val inputRevision: Int, val siteId: String, val siteName: String, val date: String, val status: String,
    val atomicity: String, val createdAt: Long, val updatedAt: Long, val selectionCapturedAt: Long, val selectionHash: String, val selectedCount: Int,
    val excludedCount: Int, val savedCount: Int, val submittedCount: Int, val unavailableCount: Int, val errorCount: Int, val warningCount: Int,
    val previewComplete: Boolean, val previewProcessed: Int, val canEdit: Boolean, val canPreview: Boolean, val canCancel: Boolean,
    val template: BatchTemplate? = null, val units: List<BatchUnit> = emptyList())
@Serializable data class BatchMutation(val id: String, val version: Int)
@Serializable data class BatchUnitTarget(val itemId: String, val timesheetId: String, val version: Int)
@Serializable data class BatchUnitIssue(val itemId: String, val code: String, val message: String, val retryable: Boolean)
@Serializable data class BatchUnitResult(val id: String, val version: Int, val unitId: String, val stage: String, val outcome: String, val items: List<BatchUnitTarget> = emptyList(), val issues: List<BatchUnitIssue> = emptyList(), val workLimitWarnings: List<com.workpasshub.android.data.worklimit.LimitWarning> = emptyList())
@Serializable data class BatchReceipt(val found: Boolean, val action: String? = null, val result: JsonObject? = null)

/** Unsaved selection is always scoped to an exact site/date/search. all_matching is expanded only by the server. */
data class BatchSelection(val allMatching: Boolean = false, val selected: Set<String> = emptySet(), val excluded: Set<String> = emptySet()) {
    fun contains(id: String) = if (allMatching) id !in excluded else id in selected
    fun toggle(id: String): BatchSelection = if (allMatching) copy(excluded = if (id in excluded) excluded - id else excluded + id) else copy(selected = if (id in selected) selected - id else selected + id)
    fun count(total: Int) = if (allMatching) (total - excluded.size).coerceAtLeast(0) else selected.size
    fun fields(search: String): JsonObject = buildJsonObject {
        put("mode", if (allMatching) "all_matching" else "explicit")
        if (allMatching) { put("search", search); put("excludedPersonIds", JsonArray(excluded.sorted().map(::JsonPrimitive))) }
        else put("personIds", JsonArray(selected.sorted().map(::JsonPrimitive)))
    }
}

/** Empty input is deliberately distinct from an explicitly entered zero-minute template. */
data class BatchEditor(val start: String = "", val end: String = "", val breaks: String = "", val normal: String = "", val overtime: String = "", val remark: String = "") {
    val empty get() = listOf(start,end,breaks,normal,overtime,remark).all(String::isBlank)
    fun template(): BatchTemplate {
        fun minutes(value: String) = value.toIntOrNull()?.takeIf { it in 0..1440 } ?: error("batch_invalid_minutes")
        val b=minutes(breaks); val n=minutes(normal); val o=minutes(overtime)
        require(n+o<=1440) { "batch_invalid_minutes" }
        require(start.isBlank()==end.isBlank()) { "batch_time_pair" }
        if(start.isBlank()) require(b==0) { "batch_time_pair" }
        else {
            fun clock(value:String, ending:Boolean):Int {
                if(ending && value=="24:00") return 1440
                require(Regex("^([01]\\d|2[0-3]):[0-5]\\d$").matches(value)) { "batch_time_pair" }
                return value.take(2).toInt()*60+value.takeLast(2).toInt()
            }
            val span=clock(end,true)-clock(start,false)
            require(span>0 && b<=span && n+o==span-b) { "batch_time_balance" }
        }
        require(remark.length<=4000)
        return BatchTemplate(start.ifBlank { null },end.ifBlank { null },b,n,o,remark)
    }
    companion object { fun from(value: BatchTemplate?) = value?.let { BatchEditor(it.startTime.orEmpty(),it.endTime.orEmpty(),it.breakMinutes.toString(),it.normalMinutes.toString(),it.otMinutes.toString(),it.remark) } ?: BatchEditor() }
}

fun BatchUnitResult.committed() = outcome in listOf("committed","replayed")
fun BatchTemplate.fields(): JsonObject = batchJson.encodeToJsonElement(this).jsonObject

fun validateBatchResult(action:String,data:JsonObject,result:JsonObject){
    val mutation=batchJson.decodeFromJsonElement<BatchMutation>(result)
    require(mutation.id.isNotBlank() && mutation.version>0){"invalid_response"}
    data["id"]?.jsonPrimitive?.contentOrNull?.let {require(mutation.id==it){"invalid_response"}}
    if(action.startsWith("unit.")){
        val unit=batchJson.decodeFromJsonElement<BatchUnitResult>(result)
        require(unit.outcome in listOf("committed","replayed","blocked") && unit.stage==action.substringAfter('.') && unit.unitId==data.getValue("unitId").jsonPrimitive.content){"invalid_response"}
        require(unit.outcome!="blocked" || unit.items.isEmpty()){"invalid_response"}
    }
}
