package com.workpasshub.android.data.payroll

import kotlinx.serialization.Serializable

@Serializable data class PublishedFinancialPayment(val kind: String, val status: String, val paidOn: String, val amountCents: Long) {
    fun validate() {
        require(kind in setOf("payroll_payment", "payroll_reversal") && status in setOf("posted", "reversed") && amountCents >= 0) { "invalid_response" }
        payrollDate(paidOn)
    }
}
/** Only a correction explicitly included in the employee's disclosed snapshot. */
@Serializable data class PublishedLeaveFinancialSource(val publicationId: String, val postingId: String, val correctionId: String, val signedDeltaCents: Long, val approvedAt: Long) {
    fun validate(asOf: Long) {
        require(listOf(publicationId, postingId, correctionId).all { it.isNotBlank() && it.length <= 200 } && signedDeltaCents in -9_007_199_254_740_991L..9_007_199_254_740_991L && approvedAt in 1..asOf) { "invalid_response" }
    }
}
@Serializable data class PublishedFinancialSnapshot(
    val format: String, val publicationId: String, val payrollId: String, val personId: String, val asOf: Long,
    val targetNetCents: Long, val paidCents: Long, val payableCents: Long, val recoverableCents: Long,
    val bankReservedCents: Long, val payments: List<PublishedFinancialPayment>, val sources: List<PublishedLeaveFinancialSource> = emptyList(),
) {
    fun validate(expectedPayroll: String, expectedPerson: String, expectedPublication: String?, scope: String) {
        require(scope == "mine" && format == "published_financial_v1" && payrollId == expectedPayroll && personId == expectedPerson && publicationId == expectedPublication && asOf > 0 && payments.size <= 1000 && listOf(targetNetCents, paidCents, payableCents, recoverableCents, bankReservedCents).all { it >= 0 }) { "invalid_response" }
        payments.forEach { it.validate() }
        require(sources.size <= 20 && sources.map { it.postingId }.distinct().size == sources.size && sources.map { it.publicationId }.distinct().size == sources.size) { "invalid_response" }
        sources.forEach { it.validate(asOf) }
    }
}
