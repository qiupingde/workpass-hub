package com.workpasshub.android.data.profile

import kotlinx.serialization.Serializable

@Serializable data class FamilyCorrectionRow(
    val id: String, val companyId: String, val personId: String, val memberId: String,
    val status: String, val version: Int, val createdAt: Long, val decidedAt: Long? = null
)
@Serializable data class FamilyCorrectionPage(val items: List<FamilyCorrectionRow>, val nextCursor: ContactCursor? = null) {
    fun validate(company: String, person: String, status: String, previous: List<FamilyCorrectionRow> = emptyList()) {
        require(status == "pending" || status == "closed")
        require(items.size <= 20 && items.all {
            it.companyId == company && it.personId == person && it.id.isNotBlank() && it.id.length <= 100 &&
                it.memberId.isNotBlank() && it.memberId.length <= 100 && it.version > 0 && it.createdAt >= 0 &&
                if (status == "pending") it.status == "pending" && it.decidedAt == null
                else it.status in setOf("approved", "rejected", "cancelled") && it.decidedAt != null && it.decidedAt >= 0
        })
        require(items.map { it.id }.toSet().size == items.size && items.none { row -> previous.any { it.id == row.id } })
        require(nextCursor == null || items.lastOrNull()?.let { it.id == nextCursor.id && it.createdAt == nextCursor.createdAt } == true)
    }
}

@Serializable data class FamilyCorrectionFields(val name: String, val relation: String, val birthDate: String? = null) {
    fun validate() {
        require(name.isNotBlank() && name.length <= 120 && relation in setOf("spouse", "child", "parent", "other"))
        if (birthDate != null) require(runCatching { java.time.LocalDate.parse(birthDate).toString() == birthDate }.getOrDefault(false))
    }
}
@Serializable data class FamilyCorrectionReview(val decision: String, val reason: String, val reviewerId: String, val decidedAt: Long)
@Serializable data class FamilyCorrectionDetail(
    val id: String, val companyId: String, val personId: String, val memberId: String,
    val version: Int, val status: String, val createdAt: Long, val before: FamilyCorrectionFields,
    val proposed: FamilyCorrectionFields, val reason: String, val stale: Boolean? = null, val review: FamilyCorrectionReview? = null
) {
    fun validate(company: String, person: String, user: String, row: FamilyCorrectionRow) {
        require(id == row.id && companyId == company && personId == person && memberId == row.memberId &&
            version == row.version && status == row.status && createdAt == row.createdAt && reason.isNotBlank() && reason.length <= 500)
        before.validate(); proposed.validate()
        if (status == "pending") require(review == null && stale != null && row.decidedAt == null)
        else {
            val r = requireNotNull(review)
            val expected = when (status) { "approved" -> "approve"; "rejected" -> "reject"; "cancelled" -> "cancel"; else -> error("invalid status") }
            require(stale == null && r.decision == expected && r.reason.isNotBlank() && r.reason.length <= 500 &&
                r.reviewerId.isNotBlank() && r.reviewerId.length <= 100 && r.decidedAt == row.decidedAt &&
                if (status == "cancelled") r.reviewerId == user else r.reviewerId != user)
        }
    }
}

@Serializable data class FamilyRecoveryMarker(val operation: String, val requestKey: String) {
    fun validate() {
        require(operation in setOf("submit", "cancel"))
        require(runCatching { java.util.UUID.fromString(requestKey).toString() == requestKey }.getOrDefault(false))
    }
}
