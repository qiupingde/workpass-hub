package com.workpasshub.android.data

import kotlinx.serialization.Serializable
import java.time.LocalDate

/** Candidate protocol only; server and UI capability checks remain mandatory. */
@Serializable data class ReassignedLeaveApprover(val userId: String, val name: String, val decision: String)
@Serializable data class ReassignedLeaveItem(
    val id: String, val personId: String, val personName: String,
    val leaveType: String, val startOn: String, val endOn: String, val reason: String,
    val version: Int, val durationMinutes: Int, val policyName: String,
    val policyNameTranslations: Map<String, String> = emptyMap(),
    val currentStep: Int, val stepCount: Int, val approvers: List<ReassignedLeaveApprover>,
)
@Serializable data class ReassignedLeavePage(val items: List<ReassignedLeaveItem>, val nextCursor: String?) {
    fun validate(expectedUserId: String) {
        require(expectedUserId.length in 1..100) { "invalid_response" }
        require(items.size <= 50 && items.map { it.id }.toSet().size == items.size) { "invalid_response" }
        require(nextCursor == null || (nextCursor.length in 1..1024 && nextCursor.matches(Regex("^[A-Za-z0-9_-]+$")))) { "invalid_response" }
        items.forEach { item ->
            require(item.id.length in 1..100 && item.personId.length in 1..100 && item.personName.length <= 200) { "invalid_response" }
            require(item.leaveType in setOf("annual", "sick", "unpaid", "other") && item.version > 0 && item.durationMinutes in 1..44640) { "invalid_response" }
            val start = runCatching { LocalDate.parse(item.startOn) }.getOrNull()
            val end = runCatching { LocalDate.parse(item.endOn) }.getOrNull()
            require(start != null && end != null && !end.isBefore(start) && java.time.temporal.ChronoUnit.DAYS.between(start, end) <= 30) { "invalid_response" }
            require(item.reason.length <= 1000 && item.policyName.length <= 200 && item.currentStep in 1..5 && item.stepCount in item.currentStep..5) { "invalid_response" }
            require(item.approvers.size in 1..20 && item.approvers.map { it.userId }.toSet().size == item.approvers.size) { "invalid_response" }
            require(item.approvers.all { it.userId.length in 1..100 && it.name.length <= 200 && it.decision in setOf("pending", "approved") }) { "invalid_response" }
            require(item.approvers.any { it.userId == expectedUserId && it.decision == "pending" }) { "invalid_response" }
            require(item.policyNameTranslations.size <= 8 && item.policyNameTranslations.all { (k,v) -> k in setOf("en","zh","bn","ms","th","hi","my","ta") && v.length <= 100 }) { "invalid_response" }
        }
    }
}
