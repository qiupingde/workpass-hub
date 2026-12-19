package com.workpasshub.android.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.LocalDate
import java.time.temporal.ChronoUnit
import java.util.UUID

@Serializable data class LeaveRequest(
    val id: String, val personId: String, val personName: String = "",
    val leaveType: String, val startOn: String, val endOn: String, val reason: String,
    val status: String, val reviewReason: String = "", val version: Int,
    val createdAt: Long = 0, val canCancel: Boolean = false, val canReview: Boolean = false,
    val medicalEvidence: LeaveMedicalEvidenceRule? = null,
    val medicalEvidenceStatus: String? = null,
    val calculationMode: String? = null, val segments: List<LeaveSegment>? = null,
    val snapshotIssue: Boolean = false,
    val managed: Boolean = false, val policyId: String? = null, val policyName: String? = null,
    val durationMinutes: Int? = null, val dailyMinutes: Int? = null, val unit: String? = null,
    val currentStep: Int? = null, val stepCount: Int? = null,
    val workflowRevision: Int? = null, val policyRevision: Int? = null,
    val stages: List<LeaveApprovalStage> = emptyList(),
    val funding: com.workpasshub.android.data.entitlement.LeaveFunding? = null,
    val revocation: com.workpasshub.android.data.entitlement.LeaveRevocationSummary? = null,
    val canRequestRevocation: Boolean = false,
    val dayExplanations: List<com.workpasshub.android.data.holiday.LeaveDayExplanation>? = null,
    val workflowMatch: LeaveWorkflowMatch? = null, val routeName: String? = null,
    val policyNameTranslations: Map<String, String> = emptyMap(),
    val workflowName: String? = null, val workflowNameTranslations: Map<String, String> = emptyMap(),
)
@Serializable data class LeavePage(
    val items: List<LeaveRequest> = emptyList(), val total: Int = 0,
    val page: Int = 1, val pageSize: Int = 20, val canReview: Boolean = false,
) {
    fun validateFixedOnly() { require(items.all { (it.calculationMode == null || it.calculationMode == "fixed") && it.segments.orEmpty().all { segment -> segment.businessDate == null } }) { "leave_format_unsupported" } }
    fun validateRosterV2() { items.forEach { row ->
        if (row.calculationMode == "roster") {
            val policy=row.policyId ?: throw IllegalArgumentException("invalid_response"); val amount=row.durationMinutes ?: throw IllegalArgumentException("invalid_response")
            val preview=LeavePreview(managed=true,canSubmit=false,calculationMode="roster",policyId=policy,durationMinutes=amount,segments=row.segments ?: throw IllegalArgumentException("invalid_response"))
            require(rosterDisplaySegments(preview, LeaveFormatCapabilities(fixedAvailable=true,rosterRead=true), "roster", policy) != null) { "invalid_response" }
        } else require((row.calculationMode == null || row.calculationMode == "fixed") && row.segments.orEmpty().all { it.businessDate == null }) { "leave_format_unsupported" }
    } }
}
data class LeaveDraft(
    val leaveType: String = "annual", val startOn: String = singaporeToday(),
    val endOn: String = singaporeToday(), val reason: String = "",
    val policyId: String? = null, val unit: String = "day", val halfDay: String = "am",
    val startTime: String = "09:00", val endTime: String = "10:00",
    val idempotencyKey: String = UUID.randomUUID().toString(),
) {
    /** Quantities and approvers are server decisions, never client-submitted values. */
    fun applicationFields(): Map<String, String?> = buildMap {
        put("leaveType", leaveType); put("startOn", startOn); put("endOn", endOn)
        policyId?.let { put("policyId", it); put("unit", unit) }
        if (policyId != null && unit == "half_day") put("halfDay", halfDay)
        if (policyId != null && unit == "hours") { put("startTime", startTime); put("endTime", endTime) }
    }
    fun submission(fundingFingerprint: String? = null, previewFingerprint: String? = null, yearBreakdownFormat: Boolean = false) = buildJsonObject {
        applicationFields().forEach { (key, value) -> value?.let { put(key, it) } }
        put("reason", reason.trim()); put("idempotencyKey", idempotencyKey)
        fundingFingerprint?.let { put("fundingFingerprint", it) }
        previewFingerprint?.let { put("previewFingerprint", it) }
        if (yearBreakdownFormat) put("yearBreakdownFormat", "v1")
    }
}
object LeaveValidation {
    fun validate(draft: LeaveDraft, requireReason: Boolean = true): String? {
        if (draft.leaveType !in setOf("annual", "sick", "unpaid", "other")) return "invalid_leave_type"
        val start = runCatching { LocalDate.parse(draft.startOn) }.getOrNull() ?: return "invalid_date"
        val end = runCatching { LocalDate.parse(draft.endOn) }.getOrNull() ?: return "invalid_date"
        val days = ChronoUnit.DAYS.between(start, end) + 1
        if (days !in 1..31) return "invalid_leave_range"
        if (draft.unit !in setOf("day", "half_day", "hours")) return "leave_invalid_unit"
        if (draft.policyId == null && draft.unit != "day") return "leave_policy_required"
        if (draft.unit != "day" && start != end) return "leave_partial_single_date"
        if (draft.unit == "half_day" && draft.halfDay !in setOf("am", "pm")) return "leave_invalid_half"
        if (draft.unit == "hours") {
            val pattern = Regex("^([01]\\d|2[0-3]):[0-5]\\d$")
            if (!pattern.matches(draft.startTime) || (!pattern.matches(draft.endTime) && draft.endTime != "24:00") || draft.endTime <= draft.startTime)
                return "leave_invalid_hours"
        }
        if (requireReason && draft.reason.trim().length !in 1..1000) return "leave_reason_required"
        return null
    }
}
