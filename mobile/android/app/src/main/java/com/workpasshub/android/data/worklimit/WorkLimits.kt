package com.workpasshub.android.data.worklimit

import com.workpasshub.android.data.WorkPassApi
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.*

@Serializable data class LimitRule(val window: String, val metric: String, val maxMinutes: Int, val mode: String)
@Serializable data class LimitPolicySpec(val enforcementStage: String, val weekStartsOn: Int, val rules: List<LimitRule>)
@Serializable data class LimitPolicy(val id: String, val revision: Int, val version: Int, val name: String, val status: String, val isCurrent: Boolean, val definition: LimitPolicySpec, val createdAt: Long, val publishedAt: Long? = null)
@Serializable data class LimitBounds(val maxRules: Int, val maxChanges: Int, val pageSize: Int)
@Serializable data class LimitConfiguration(val companyId: String, val userId: String, val personId: String? = null, val timezone: String, val status: String, val policy: LimitPolicy? = null, val canManage: Boolean, val canReview: Boolean, val canEvaluate: Boolean, val limits: LimitBounds)
@Serializable data class LimitSnapshot(val id: String, val personId: String, val date: String, val normalMinutes: Int, val otMinutes: Int, val status: String)
@Serializable data class LimitTarget(val timesheetId: String? = null, val personId: String, val personName: String, val siteId: String, val date: String, val beforeVersion: Int? = null, val before: LimitSnapshot? = null, val after: LimitSnapshot? = null)
@Serializable data class LimitAssessment(val personId: String, val personName: String, val window: String, val metric: String, val startDate: String, val endDate: String, val maxMinutes: Int, val mode: String, val deltaMinutes: Int, val previousMinutes: Int, val proposedMinutes: Int, val overByMinutes: Int, val worsening: Boolean, val outcome: String)
@Serializable data class LimitOperation(val action: String, val data: JsonObject) {
    fun validate() {
        require(action in actions) { "invalid_response" }
        require("idempotencyKey" !in data && "workLimitAuthorization" !in data) { "invalid_response" }
    }
    val endpoint: String get() = when(action) {
        "batch.unit.save", "batch.unit.submit" -> "api/hr/time-batches"
        "attendance.drafts.create" -> "api/hr/attendance"
        else -> "api/hr/command"
    }
    val endpointAction: String get() = action.removePrefix("batch.").removePrefix("attendance.")
    companion object {
        val actions = setOf("time.save", "time.submit", "time.approve", "batch.unit.save", "batch.unit.submit", "attendance.drafts.create")
        fun from(action: String, data: JsonObject) = LimitOperation(action, JsonObject(data.filterKeys { it !in setOf("idempotencyKey", "workLimitAuthorization") })).also { it.validate() }
    }
}
@Serializable data class LimitWarning(val personId:String,val window:String,val metric:String,val startDate:String,val endDate:String,val maxMinutes:Int,val previousMinutes:Int,val proposedMinutes:Int,val overByMinutes:Int)
fun limitWarnings(result:JsonObject):List<LimitWarning> = result["workLimitWarnings"]?.let { limitJson.decodeFromJsonElement<List<LimitWarning>>(it) }.orEmpty()

@Serializable data class LimitAuthorization(val evaluationId: String, val exceptionId: String)
@Serializable data class LimitPreview(
    val companyId: String, val timezone: String, val status: String, val policy: LimitPolicy? = null,
    val countedStatuses: List<String>, val operation: LimitOperation, val inputFingerprint: String,
    val targets: List<LimitTarget>, val assessments: List<LimitAssessment>, val evaluatedAt: Long, val canCreateEvaluation: Boolean,
)
@Serializable data class LimitEvaluation(
    val companyId: String, val timezone: String, val status: String, val policy: LimitPolicy? = null,
    val countedStatuses: List<String>, val operation: LimitOperation, val inputFingerprint: String,
    val targets: List<LimitTarget>, val assessments: List<LimitAssessment>, val evaluatedAt: Long, val canCreateEvaluation: Boolean,
    val id: String, val createdAt: Long, val sourceFingerprint: String, val sourceCurrent: Boolean,
    val canRequestException: Boolean, val exceptionId: String? = null,
) {
    fun preview() = LimitPreview(companyId, timezone, status, policy, countedStatuses, operation, inputFingerprint, targets, assessments, evaluatedAt, canCreateEvaluation)
}
@Serializable data class LimitException(
    val id: String, val version: Int, val evaluationId: String, val status: String, val sourceCurrent: Boolean,
    val requestedBy: String, val requestedByName: String, val reason: String, val reviewReason: String? = null,
    val reviewedBy: String? = null, val createdAt: Long, val reviewedAt: Long? = null, val consumedAt: Long? = null,
    val canReview: Boolean, val canCancel: Boolean, val canExecute: Boolean,
    val evaluation: LimitEvaluation, val authorization: LimitAuthorization? = null,
) {
    fun mayExecute(userId: String): Boolean = canExecute && status == "approved" && sourceCurrent && evaluation.sourceCurrent && requestedBy == userId && authorization?.evaluationId == evaluationId && authorization?.exceptionId == id
}
@Serializable data class LimitSummaryPerson(val id:String,val name:String)
@Serializable data class LimitEvaluationSummary(val id:String,val action:String,val status:String,val createdAt:Long,val requestedByName:String,val targetCount:Int,val people:List<LimitSummaryPerson>,val sourceCurrent:Boolean?=null)
@Serializable data class LimitExceptionSummary(val id:String,val evaluationId:String,val version:Int,val action:String,val status:String,val createdAt:Long,val requestedByName:String,val targetCount:Int,val people:List<LimitSummaryPerson>,val sourceCurrent:Boolean?=null)
@Serializable data class LimitUsageWindow(val window: String, val metric: String, val startDate: String, val endDate: String, val maxMinutes: Int, val mode: String, val currentMinutes: Int, val overByMinutes: Int)
@Serializable data class LimitUsage(val companyId: String, val timesheetId: String, val personId: String, val timezone: String, val status: String, val policy: LimitPolicy? = null, val countedStatuses: List<String>, val windows: List<LimitUsageWindow>)
@Serializable data class LimitMutation(val id: String, val version: Int)
@Serializable data class LimitReceipt(val found: Boolean, val action: String? = null, val result: LimitMutation? = null)

suspend inline fun <reified T> WorkPassApi.limitRead(company: String, view: String, query: Map<String, String?> = emptyMap()): T =
    limitJson.decodeFromJsonElement(request("api/hr/work-limits", query=mapOf("companyId" to company, "view" to view)+query))
suspend fun WorkPassApi.limitCommand(company: String, action: String, data: JsonObject): JsonElement =
    request("api/hr/work-limits", buildJsonObject { put("companyId",company);put("action",action);put("data",data) })
suspend fun WorkPassApi.limitPreview(company: String, operation: LimitOperation): LimitPreview {
    operation.validate()
    return limitJson.decodeFromJsonElement(limitCommand(company,"preview",buildJsonObject {put("operation",limitJson.encodeToJsonElement(operation))}))
}
suspend fun WorkPassApi.replayLimitRequest(request: PendingLimitRequest): JsonElement {
    request.validate()
    return this.request(request.endpoint, buildJsonObject {put("companyId",request.identity.companyId);put("action",request.action);put("data",request.data)})
}
