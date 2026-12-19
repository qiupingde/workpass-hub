package com.workpasshub.android.data.payroll

import com.workpasshub.android.data.WorkPassApi
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.*
import java.math.BigInteger
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId
import java.time.temporal.ChronoUnit

private fun validAdjustment(value: Boolean) = require(value) { "invalid_response" }
private const val ADJUSTMENT_LIMIT = 3_100_000_000L
private fun adjustmentAmount(value: Long) = validAdjustment(value in 0..ADJUSTMENT_LIMIT)

@Serializable data class AdjustmentPerson(val id: String, val name: String, val personCode: String, val status: String)
@Serializable data class AdjustmentEffect(val direction: String, val amountCents: Long, val currency: String) {
    fun validate() {
        validAdjustment(currency == "SGD" && direction in setOf("payable", "recoverable", "none"))
        adjustmentAmount(amountCents)
        validAdjustment((direction == "none") == (amountCents == 0L))
    }
}
/** Frozen effect and live financial state must never share a default/fallback amount. */
@Serializable data class AdjustmentSettlement(
    val availability: String, val observedAt: Long,
    val earnedCents: Long?, val settledAdvanceCents: Long?, val targetNetCents: Long?,
    val paidCents: Long?, val returnedCents: Long?, val netCashCents: Long?, val payableCents: Long?,
    val bankReservedCents: Long?, val availableToPayCents: Long?, val recoverableCents: Long?,
    val version: Int?, val canRecordReturn: Boolean,
) {
    fun validate(employee: Boolean) {
        validAdjustment(observedAt > 0 && availability in setOf("available", "unavailable"))
        val amounts = listOf(earnedCents, settledAdvanceCents, targetNetCents, paidCents, returnedCents, netCashCents, payableCents, bankReservedCents, availableToPayCents, recoverableCents)
        if (availability == "unavailable") {
            validAdjustment(amounts.all { it == null } && version == null && !canRecordReturn)
            return
        }
        validAdjustment(amounts.all { it != null } && (version ?: 0) >= 0)
        listOf(earnedCents, settledAdvanceCents, paidCents, returnedCents, payableCents, bankReservedCents, availableToPayCents, recoverableCents).forEach { adjustmentAmount(it!!) }
        validAdjustment(targetNetCents!! in -ADJUSTMENT_LIMIT..ADJUSTMENT_LIMIT && netCashCents!! in -ADJUSTMENT_LIMIT..ADJUSTMENT_LIMIT)
        validAdjustment(targetNetCents == earnedCents!! - settledAdvanceCents!! && netCashCents == paidCents!! - returnedCents!!)
        validAdjustment(targetNetCents == netCashCents!! + payableCents!! - recoverableCents!!)
        validAdjustment(payableCents == 0L || recoverableCents == 0L)
        validAdjustment(bankReservedCents!! <= payableCents && availableToPayCents == payableCents - bankReservedCents)
        if (employee) validAdjustment(!canRecordReturn)
    }
}
@Serializable data class AdjustmentAcknowledgement(val id: String, val acknowledgedAt: Long, val meaning: String)
@Serializable data class AdjustmentPublication(
    val id: String, val version: Int, val revision: Int, val contentVersion: String, val status: String,
    val publishedAt: Long, val withdrawnAt: Long?, val acknowledgement: AdjustmentAcknowledgement?,
    val canAcknowledge: Boolean, val canWithdraw: Boolean,
) {
    fun validate(employee: Boolean) {
        validAdjustment(id.isNotBlank() && version > 0 && revision > 0 && contentVersion.isNotBlank() && publishedAt > 0)
        validAdjustment(status in setOf("published", "withdrawn"))
        validAdjustment(if (status == "published") withdrawnAt == null else withdrawnAt != null && !canAcknowledge)
        acknowledgement?.let { validAdjustment(it.id.isNotBlank() && it.acknowledgedAt > 0 && it.meaning == "read_only" && !canAcknowledge) }
        if (employee) validAdjustment(status == "published" && !canWithdraw)
    }
}
@Serializable data class AdjustmentSummary(
    val representation: String, val id: String, val version: Int, val kind: String, val status: String,
    val person: AdjustmentPerson, val startOn: String, val endOn: String, val timezone: String, val postingMonth: String,
    val scheduledPayOn: String, val effect: AdjustmentEffect, val createdAt: Long, val approvedAt: Long?,
    val publication: AdjustmentPublication?,
) {
    fun validate(own: String?, scope: String) {
        validAdjustment(representation == "payroll_adjustments_v3" && id.isNotBlank() && version > 0 && kind == "revaluation")
        validAdjustment(status in setOf("draft", "approved", "cancelled") && person.id.isNotBlank() && createdAt > 0)
        ZoneId.of(timezone)
        val start = LocalDate.parse(startOn); val end = LocalDate.parse(endOn)
        validAdjustment(start.year in 2000..2199 && end.year in 2000..2199 && ChronoUnit.DAYS.between(start, end) in 0..30)
        validAdjustment(YearMonth.parse(postingMonth).year in 2000..2199 && LocalDate.parse(scheduledPayOn).year in 2000..2199)
        effect.validate(); publication?.validate(scope == "mine")
        if (scope == "mine") validAdjustment(person.id == own && status == "approved" && approvedAt != null && publication != null)
    }
}
@Serializable data class AdjustmentOriginalReference(val id: String, val canOpenRecord: Boolean)
@Serializable data class AdjustmentPayableReference(val id: String, val version: Int, val availableToPayCents: Long, val bankReservedCents: Long)
@Serializable data class AdjustmentDetail(
    val representation: String, val id: String, val version: Int, val kind: String, val status: String,
    val person: AdjustmentPerson, val startOn: String, val endOn: String, val timezone: String, val postingMonth: String,
    val scheduledPayOn: String, val effect: AdjustmentEffect, val createdAt: Long, val approvedAt: Long?,
    val publication: AdjustmentPublication?, val originalPayroll: AdjustmentOriginalReference?,
    val calculationId: String, val calculationRevision: Int, val sourceFingerprint: String,
    val intentFingerprint: String, val intent: JsonObject?, val employeeNote: String, val managementReason: String?,
    val lineCount: Int, val sourceCount: Int, val currentSettlement: AdjustmentSettlement,
    val payablePayroll: AdjustmentPayableReference?, val canRefresh: Boolean, val canApprove: Boolean,
    val canCancel: Boolean, val canPublish: Boolean, val blockerCodes: List<String>,
) {
    fun validate(expected: String, own: String?, scope: String) {
        validAdjustment(id == expected && calculationId.isNotBlank() && calculationRevision > 0)
        AdjustmentSummary(representation, id, version, kind, status, person, startOn, endOn, timezone, postingMonth, scheduledPayOn, effect, createdAt, approvedAt, publication).validate(own, scope)
        validAdjustment(lineCount >= 0 && sourceCount >= 0)
        currentSettlement.validate(scope == "mine")
        originalPayroll?.let { validAdjustment(it.id.isNotBlank()) }
        payablePayroll?.let { validAdjustment(it.id.isNotBlank() && it.version > 0); adjustmentAmount(it.availableToPayCents); adjustmentAmount(it.bankReservedCents) }
        if (scope == "mine") validAdjustment(intent == null && managementReason == null && payablePayroll == null && sourceFingerprint.isEmpty() && intentFingerprint.isEmpty() && !canRefresh && !canApprove && !canCancel && !canPublish)
        else validAdjustment(sourceFingerprint.isNotBlank() && intentFingerprint.isNotBlank())
    }
}
@Serializable data class AdjustmentRate(val minorUnits: Long, val per: PayrollFraction, val rounding: String) {
    fun validate() { payrollAmount(minorUnits); per.validate(); validAdjustment(per.numerator > 0 && rounding in setOf("half_up", "down", "up")) }
}
@Serializable data class AdjustmentRateSegment(val actualDates: List<String>, val quantity: PayrollExactFraction, val rate: AdjustmentRate) {
    fun validate() { validAdjustment(actualDates.isNotEmpty() && actualDates.distinct().size == actualDates.size); actualDates.forEach(::payrollDate); quantity.validate(); rate.validate() }
}
@Serializable data class AdjustmentLine(
    val id: String, val originalLineId: String, val label: String, val type: String, val category: String,
    val actualDates: List<String>, val quantity: PayrollExactFraction, val unit: String, val rate: AdjustmentRate?, val rateSegments: List<AdjustmentRateSegment>,
    val effect: AdjustmentEffect, val beforeCents: Long?, val targetCents: Long?, val employeeExplanation: String, val sourceCount: Int,
) {
    fun validate(employee: Boolean) {
        validAdjustment(id.isNotBlank() && originalLineId.isNotBlank() && type in setOf("earning", "deduction") && sourceCount >= 0)
        validAdjustment(unit in setOf("minute", "hour", "day", "occurrence", "period") && actualDates.isNotEmpty())
        actualDates.forEach(::payrollDate); quantity.validate(); rate?.validate(); effect.validate()
        validAdjustment(rateSegments.isNotEmpty()); rateSegments.forEach { it.validate(); validAdjustment(actualDates.containsAll(it.actualDates)) }
        val segmentDates = rateSegments.flatMap { it.actualDates }
        validAdjustment(segmentDates.distinct().size == segmentDates.size && segmentDates.toSet() == actualDates.toSet())
        var n = BigInteger.ZERO; var d = BigInteger.ONE
        rateSegments.forEach { segment ->
            val sn = BigInteger(segment.quantity.numerator); val sd = BigInteger(segment.quantity.denominator)
            n = n * sd + sn * d; d *= sd; val gcd = n.gcd(d); n /= gcd; d /= gcd
        }
        validAdjustment(n * BigInteger(quantity.denominator) == BigInteger(quantity.numerator) * d)
        if (rate != null) validAdjustment(rateSegments.all { it.rate == rate })
        if (employee) validAdjustment(beforeCents == null && targetCents == null)
        else { validAdjustment(requireNotNull(beforeCents) { "invalid_response" } in -100_000_000L..100_000_000L); validAdjustment(requireNotNull(targetCents) { "invalid_response" } in -100_000_000L..100_000_000L) }
    }
}
@Serializable data class AdjustmentCashReturn(
    val id: String, val version: Int, val caseId: String, val kind: String, val amountCents: Long,
    val occurredOn: String, val method: String, val reference: String, val reason: String,
    val status: String, val reversesId: String?, val canReverse: Boolean,
) {
    fun validate(employee: Boolean) {
        validAdjustment(id.isNotBlank() && caseId.isNotBlank() && version > 0 && amountCents > 0); adjustmentAmount(amountCents)
        payrollDate(occurredOn); validAdjustment(method in setOf("cash", "bank_transfer", "other") && status in setOf("posted", "reversed"))
        validAdjustment(kind in setOf("cash_return", "cash_return_reversal") && if (kind == "cash_return_reversal") !reversesId.isNullOrBlank() && !canReverse else reversesId == null)
        if (employee) validAdjustment(!canReverse)
    }
}
@Serializable data class AdjustmentLimits(val maxLines: Int, val maxSources: Int, val maxPageSize: Int, val maxAmountCents: Long, val maxRateChanges: Int)
@Serializable data class AdjustmentConfiguration(
    val representation: String, val supportedKinds: List<String>, val canReadManagement: Boolean,
    val canCreate: Boolean, val canApprove: Boolean, val canRecordReturn: Boolean, val canReadMine: Boolean,
    val limits: AdjustmentLimits,
) {
    fun validate() {
        validAdjustment(representation == "payroll_adjustments_v3" && supportedKinds == listOf("revaluation"))
        validAdjustment(limits.maxPageSize in 1..50 && limits.maxAmountCents in 1..ADJUSTMENT_LIMIT && limits.maxLines > 0 && limits.maxSources > 0)
    }
}
@Serializable data class AdjustmentMutationResult(val entity: String, val id: String, val version: Int, val caseId: String) {
    fun validateAcknowledgement(expected: String) = validAdjustment(entity == "acknowledgement" && id.isNotBlank() && version > 0 && caseId == expected)
}
suspend inline fun <reified T> WorkPassApi.adjustmentsRead(company: String, view: String, params: Map<String, String?> = emptyMap()): T =
    payrollJson.decodeFromJsonElement(request("api/hr/payroll-adjustments", query = mapOf("companyId" to company, "view" to view) + params))
suspend fun WorkPassApi.adjustmentsConfiguration(company: String): AdjustmentConfiguration = adjustmentsRead(company, "configuration")
suspend fun WorkPassApi.adjustmentsList(company: String, scope: String, month: String, status: String, page: Int): PayrollPage<AdjustmentSummary> =
    adjustmentsRead(company, "cases", mapOf("scope" to scope, "postingMonth" to month.ifBlank { null }, "status" to status.ifBlank { null }, "page" to "$page", "pageSize" to "20"))
suspend fun WorkPassApi.adjustmentDetail(company: String, scope: String, id: String): AdjustmentDetail = adjustmentsRead(company, "case", mapOf("scope" to scope, "id" to id))
suspend inline fun <reified T> WorkPassApi.adjustmentSection(company: String, scope: String, id: String, view: String, page: Int, calculationId: String? = null): PayrollPage<T> =
    adjustmentsRead(company, view, mapOf("scope" to scope, "id" to id, "page" to "$page", "pageSize" to "20", "calculationId" to calculationId))
suspend fun WorkPassApi.adjustmentAcknowledge(company: String, data: JsonObject): AdjustmentMutationResult =
    payrollJson.decodeFromJsonElement(request("api/hr/payroll-adjustments", buildJsonObject { put("companyId", company); put("action", "acknowledge"); put("data", data) }))
suspend fun WorkPassApi.adjustmentReceipt(company: String, key: String): AdjustmentMutationResult = adjustmentsRead(company, "receipt", mapOf("idempotencyKey" to key))
