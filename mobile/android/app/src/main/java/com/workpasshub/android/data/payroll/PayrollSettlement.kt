package com.workpasshub.android.data.payroll

import com.workpasshub.android.data.WorkPassApi
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.*
import java.math.BigInteger
import java.time.LocalDate
import java.time.YearMonth

val payrollJson = Json { ignoreUnknownKeys = true; encodeDefaults = true; explicitNulls = true }
private fun invalid(condition: Boolean) = require(condition) { "invalid_response" }
internal fun payrollDate(value: String) { invalid(runCatching { LocalDate.parse(value) }.isSuccess) }
internal fun payrollAmount(value: Long) { invalid(value in 0..100_000_000) }

@Serializable data class PayrollPage<T>(val items: List<T>, val total: Int, val page: Int, val pageSize: Int, @kotlinx.serialization.Transient val unsupportedLegacyCount: Int = 0) {
    fun validate(expected: Int) { invalid(page == expected && pageSize in 1..50 && total >= 0 && items.size <= pageSize) }
}
@Serializable data class PayrollLimits(val maxPeriodDays: Int, val maxSources: Int, val maxLines: Int, val maxManualLines: Int, val maxAbsenceIntervals: Int, val maxPageSize: Int, val maxAmountCents: Long)
@Serializable data class PayrollConfiguration(val personId: String?, val timezone: String, val currency: String,
    val canReadMine: Boolean, val canReadManagement: Boolean, val canManagePolicies: Boolean, val canCreate: Boolean,
    val canApprove: Boolean, val canPublish: Boolean, val canRecordPayment: Boolean, val limits: PayrollLimits) {
    fun validate(ownPerson: String?) { invalid(currency == "SGD" && personId == ownPerson && limits.maxPageSize in 1..50 && limits.maxAmountCents in 1..100_000_000) }
}
@Serializable data class PayrollTotals(val currency: String, val grossCents: Long, val otherDeductionsCents: Long, val allocatedCents: Long, val netCents: Long) {
    fun validate() { invalid(currency == "SGD"); listOf(grossCents, otherDeductionsCents, allocatedCents, netCents).forEach(::payrollAmount) }
}
@Serializable data class PayrollPeriod(val key: String, val startOn: String, val endOn: String, val timezone: String) {
    fun validate(period: String) { val month = YearMonth.parse(period); invalid(key == period && startOn == month.atDay(1).toString() && endOn == month.atEndOfMonth().toString()) }
}
@Serializable data class PayrollSummary(val id: String, val version: Int, val mode: String, val personId: String, val personName: String,
    val period: String, val status: String, val totals: PayrollTotals, val approvedAt: Long?, val publicationStatus: String,
    val publicationId: String?, val publicationVersion: Int?, val publishedAt: Long?, val acknowledgedAt: Long?,
    val sourceCurrent: Boolean?, val canOpenRecord: Boolean,
    @kotlinx.serialization.Transient val windowPeriod: PayrollWindowPeriod? = null) {
    fun validate(own: String?, scope: String, summary: Boolean = true) {
        invalid(id.isNotBlank() && version > 0 && personId.isNotBlank() && mode in listOf("legacy_manual", "source") && status in listOf("draft", "approved", "void"))
        YearMonth.parse(period); windowPeriod?.let { it.validate(mode); invalid(it.postingMonth == period) }; totals.validate(); if (summary) invalid(sourceCurrent == null)
        if (scope == "mine") {
            invalid(windowPeriod?.kind != "adjustment_payable")
            invalid(personId == own && status != "draft")
            invalid(if (mode == "source") publicationStatus == "published" && !publicationId.isNullOrBlank() && (publicationVersion ?: 0) > 0 && publishedAt != null
                else status == "approved" && publicationStatus == "legacy_visible" && publicationId == null && publishedAt == null)
        }
    }
}
@Serializable data class PayrollAcknowledgement(val id: String, val publicationId: String, val publicationVersion: Int, val acknowledgedAt: Long, val meaning: String)
@Serializable data class PayrollPublication(val id: String, val version: Int, val revision: Int, val contentVersion: Int,
    val payrollId: String, val calculationId: String, val status: String, val publishedAt: Long, val withdrawnAt: Long?,
    val acknowledgement: PayrollAcknowledgement?, val canAcknowledge: Boolean, val canWithdraw: Boolean) {
    fun validate(parent: String) {
        invalid(id.isNotBlank() && payrollId == parent && version > 0 && revision > 0 && contentVersion > 0 && status in listOf("published", "withdrawn"))
        acknowledgement?.let { invalid(it.id.isNotBlank() && it.publicationId == id && it.publicationVersion == contentVersion && it.meaning == "read_only") }
        if (status != "published") invalid(!canAcknowledge)
    }
}
@Serializable data class PayrollCurrentPayment(val observedAt: Long, val paidCents: Long?, val bankReservedCents: Long?,
    val outstandingCents: Long?, val availableToPayCents: Long?, val status: String, val canRecordPayment: Boolean, val canOpenPaymentRecords: Boolean) {
    fun validate(payrollStatus: String, adjustmentOptIn: Boolean = false) {
        if (status == "unavailable") {
            invalid(adjustmentOptIn && observedAt > 0 && listOf(paidCents, bankReservedCents, outstandingCents, availableToPayCents).all { it == null } && !canRecordPayment && !canOpenPaymentRecords)
            return
        }
        listOf(paidCents, bankReservedCents, outstandingCents, availableToPayCents).forEach { payrollAmount(requireNotNull(it) { "invalid_response" }) }
        invalid(status in listOf("unpaid", "partially_paid", "paid", "not_payable"))
        if (payrollStatus != "approved") invalid(status == "not_payable" && outstandingCents == 0L && availableToPayCents == 0L && !canRecordPayment)
    }
}
@Serializable data class PayrollBeneficiary(val id: String, val version: Int, val accountMasked: String, val capturedAt: Long)
@Serializable data class PayrollFrozenIdentity(val companyName: String, val personName: String, val personCode: String, val beneficiary: PayrollBeneficiary?)
@Serializable data class PayrollLeaveBalance(val policyKey: String, val policyName: String, val fundingKind: String,
    val balanceId: String? = null, val accountId: String?, val year: Int?, val unit: String, val ticksPerUnit: Int,
    val grantedTicks: Long, val reservedTicks: Long, val usedTicks: Long, val availableTicks: Long, val accrualDueTicks: Long?,
    val includedInAvailable: Boolean, val accruedTicks: Long? = null, val adjustedTicks: Long? = null,
    val availableIncludingAccrualDueTicks: Long? = null, val closedToAccountId: String? = null, val accountVersion: Int? = null,
    val expiredTicks: Long? = null, val revokedTicks: Long? = null, val transferredOutTicks: Long? = null,
    val futureTicks: Long? = null, val dueExpiryTicks: Long? = null, val settlementDueYears: List<Int>? = null, val legacyPolicyKey: String? = null,
    val accrualDueIssueCode: String? = null, val policyNameTranslations: Map<String, String> = emptyMap()) {
    fun validate() {
        invalid(policyKey.isNotBlank() && fundingKind in listOf("legacy_aggregate", "entitlement_lots"))
        invalid(policyNameTranslations.size <= 8 && policyNameTranslations.all { (key, value) -> key in setOf("en", "zh", "bn", "ms", "th", "hi", "my", "ta") && value.isNotBlank() && value.length <= 120 })
        invalid((unit == "minute" && ticksPerUnit == 1) || (unit == "day" && ticksPerUnit in 1..2))
        if (fundingKind == "legacy_aggregate") invalid(unit == "minute" && accountId == null && year != null && accruedTicks != null && adjustedTicks != null)
        else invalid(!accountId.isNullOrBlank() && year == null && accountVersion != null && expiredTicks != null && revokedTicks != null && transferredOutTicks != null && futureTicks != null && dueExpiryTicks != null && settlementDueYears != null)
    }
}
@Serializable data class PayrollLeaveSnapshot(val asOf: Long, val effectiveDate: String, val basis: String, val balances: List<PayrollLeaveBalance>) {
    fun validate() { payrollDate(effectiveDate); invalid(basis == "posted_ledger_at_approval"); balances.forEach { it.validate() } }
}
@Serializable data class PayrollDetail(val id: String, val version: Int, val mode: String, val personId: String, val personName: String,
    val period: String, val status: String, val totals: PayrollTotals, val approvedAt: Long?, val publicationStatus: String,
    val publicationId: String?, val publicationVersion: Int?, val publishedAt: Long?, val acknowledgedAt: Long?,
    val canOpenRecord: Boolean, val projection: String, val sourceCurrent: Boolean?, val calculationId: String?, val calculationRevision: Int?,
    val sourceFingerprint: String?, val periodDetails: PayrollPeriod, val frozenIdentity: PayrollFrozenIdentity?,
    val leaveSnapshot: PayrollLeaveSnapshot?, val allocationCount: Int, val paymentCount: Int?, val currentPayment: PayrollCurrentPayment,
    val publication: PayrollPublication?, val employeeNote: String, val managementNote: String?, val intent: JsonObject?,
    val replacesPayrollId: String?, val replacedByPayrollId: String?, val lineCount: Int, val sourceCount: Int, val provenanceCount: Int,
    val sliceCount: Int, val issueCodes: List<String>, val canRefresh: Boolean, val canApprove: Boolean, val canAllocate: Boolean,
    val canVoid: Boolean, val canVoidAndReopen: Boolean, val canPublish: Boolean, val canReadSources: Boolean,
    @kotlinx.serialization.Transient val publishedFinancialSnapshot: PublishedFinancialSnapshot? = null,
    @kotlinx.serialization.Transient val paymentCountAsOf: Long? = null,
    @kotlinx.serialization.Transient val canPrintEmployeePayslip: Boolean = false,
    @kotlinx.serialization.Transient val windowPeriod: PayrollWindowPeriod? = null,
    @kotlinx.serialization.Transient val roundingAllocationCount: Int = 0,
    @kotlinx.serialization.Transient val deferredAllowanceCount: Int = 0,
    @kotlinx.serialization.Transient val settlementRepresentation: String? = null,
    @kotlinx.serialization.Transient val adjustmentSettlement: AdjustmentSettlement? = null,
    @kotlinx.serialization.Transient val adjustmentCaseId: String? = null) {
    fun validate(expected: String, own: String?, scope: String) {
        invalid(id == expected)
        PayrollSummary(id, version, mode, personId, personName, period, status, totals, approvedAt, publicationStatus, publicationId, publicationVersion, publishedAt, acknowledgedAt, sourceCurrent, canOpenRecord).validate(own, scope, false)
        if (windowPeriod == null) periodDetails.validate(period)
        else { windowPeriod.validate(mode); invalid(period == windowPeriod.postingMonth && periodDetails.startOn == windowPeriod.startOn && periodDetails.endOn == windowPeriod.endOn && periodDetails.timezone == windowPeriod.timezone) }
        currentPayment.validate(status, settlementRepresentation in setOf("adjustments_v3", "published_financial_v4")); publication?.validate(id); leaveSnapshot?.validate()
        publishedFinancialSnapshot?.validate(id, personId, publicationId, scope)
        adjustmentSettlement?.let { invalid(settlementRepresentation in setOf("adjustments_v3", "published_financial_v4")); it.validate(scope == "mine"); if (it.availability == "unavailable") invalid(currentPayment.status == "unavailable") }
        if (windowPeriod?.kind == "adjustment_payable") invalid(scope == "management" && settlementRepresentation == "adjustments_v3" && !adjustmentCaseId.isNullOrBlank())
        invalid(listOf(allocationCount, lineCount, sourceCount, provenanceCount, sliceCount, roundingAllocationCount, deferredAllowanceCount).all { it >= 0 } && (paymentCount == null || paymentCount >= 0))
        if (settlementRepresentation == "published_financial_v4") {
            invalid(scope == "mine" && currentPayment.status == "unavailable" && publication != null && version == publication.revision)
            invalid(if (publishedFinancialSnapshot == null) paymentCount == null && paymentCountAsOf == null else paymentCount == publishedFinancialSnapshot.payments.size && paymentCountAsOf == publishedFinancialSnapshot.asOf)
        } else invalid(paymentCount != null)
        publication?.let { invalid(publicationId == it.id && publicationVersion == it.contentVersion); if (status != "approved") invalid(!it.canAcknowledge) }
        if (scope == "mine") {
            invalid(projection == "employee" && managementNote == null && intent == null && !canRefresh && !canApprove && !canAllocate && !canVoid && !canVoidAndReopen && !canPublish && !currentPayment.canRecordPayment)
            invalid(publication?.canWithdraw != true)
            if (mode == "source") invalid(publication != null && publication.status == "published" && publication.withdrawnAt == null && publication.calculationId == calculationId)
            else invalid(publication == null)
        } else invalid(projection == "management")
    }
}
@Serializable data class PayrollFraction(val numerator: Long, val denominator: Long) {
    fun validate() { invalid(numerator >= 0 && denominator > 0) }
}
@Serializable data class PayrollExactFraction(val numerator: String, val denominator: String) {
    fun validate() { invalid(numerator.matches(Regex("[0-9]{1,80}")) && denominator.matches(Regex("[0-9]{1,80}")) && BigInteger(denominator).signum() > 0) }
    fun exact(): String { validate(); val n = BigInteger(numerator); val d = BigInteger(denominator); val gcd = n.gcd(d); return if (d / gcd == BigInteger.ONE) (n / gcd).toString() else "${n / gcd}/${d / gcd}" }
}
@Serializable data class PayrollRate(val currency: String, val minorUnits: Long, val per: PayrollFraction) {
    fun validate() { invalid(currency == "SGD"); payrollAmount(minorUnits); per.validate(); invalid(per.numerator > 0) }
}
@Serializable data class PayrollPolicyReference(val id: String, val key: String, val revision: Int, val name: String,
    val effectiveFrom: String, val effectiveUntil: String?, val appliedDates: List<String>, val timeBasis: String, val actualDateAllocation: String)
@Serializable data class PayrollLine(val kind: String, val id: String, val key: String, val label: String, val type: String,
    val category: String, val amountCents: Long, val unit: String?, val quantity: PayrollExactFraction?, val rate: PayrollRate?,
    val rounding: String?, val exactMinorUnits: PayrollExactFraction?, val actualDates: List<String>, val sourceCount: Int,
    val policyReferences: List<PayrollPolicyReference>, val employeeExplanation: String, val managementReason: String?,
    val windowRounding: PayrollWindowRounding? = null, val systemLabel: String? = null,
    val labelTranslations: Map<String, String> = emptyMap()) {
    fun validate(employee: Boolean) {
        invalid(id.isNotBlank() && kind in listOf("calculated", "legacy_manual") && type in listOf("earning", "deduction") && sourceCount >= 0)
        invalid(labelTranslations.size <= 8 && labelTranslations.all { (key, value) -> key in setOf("en", "zh", "bn", "ms", "th", "hi", "my", "ta") && value.isNotBlank() && value.length <= 120 })
        payrollAmount(amountCents); actualDates.forEach(::payrollDate)
        if (kind == "legacy_manual") invalid(unit == null && quantity == null && rate == null && rounding == null && exactMinorUnits == null && actualDates.isEmpty() && sourceCount == 0 && policyReferences.isEmpty())
        else { invalid(unit in listOf("minute", "hour", "day", "occurrence", "period") && rounding in listOf("half_up", "down", "up")); requireNotNull(quantity) { "invalid_response" }.validate(); requireNotNull(rate) { "invalid_response" }.validate(); requireNotNull(exactMinorUnits) { "invalid_response" }.validate() }
        if (employee) invalid(managementReason == null)
        windowRounding?.let { invalid(kind == "calculated"); it.validate(employee); invalid(amountCents == it.current.allocatedCents) }
    }
}
@Serializable data class PayrollBuckets(val normal: Int, val early_ot: Int, val late_ot: Int, val rest_day: Int, val public_holiday: Int)
@Serializable data class PayrollCanonicalMinutes(val normal: Int, val overtime: Int)
@Serializable data class PayrollSourceReference(val key: String, val kind: String, val id: String?, val version: Int?, val label: String,
    val businessDate: String?, val actualDates: List<String>, val canOpenRecord: Boolean, val leaveDetailScope: String? = null)
@Serializable data class PayrollSource(val reference: PayrollSourceReference, val adopted: Boolean, val componentKeys: List<String>,
    val canonicalMinutes: PayrollCanonicalMinutes?, val selectedMinutes: PayrollBuckets?, val quantity: PayrollExactFraction?, val quantityUnit: String?, val issueCodes: List<String>)
@Serializable data class PayrollLinkedTime(val id: String, val version: Int, val date: String)
@Serializable data class PayrollFullDay(val raw: PayrollBuckets, val counted: PayrollBuckets, val adjustmentBefore: PayrollBuckets?,
    val adjustmentRemaining: PayrollBuckets?, val deduction: PayrollBuckets, val allocatedBefore: PayrollBuckets, val allocatedAfter: PayrollBuckets)
@Serializable data class PayrollProvenance(val id: String, val groupKey: String, val wholeAllocationFingerprint: String,
    val calculationId: String, val calculationFingerprint: String, val businessDate: String, val timezone: String,
    val completeActualDates: List<String>, val completeTimesheetReferences: List<PayrollLinkedTime>, val basis: String,
    val adjustmentBasis: String?, val quantityStatementId: String?, val quantityStatementVersion: Int?, val adjustmentPolicyId: String?,
    val allocation: String, val anchorPolicy: PayrollPolicyReference, val fullDay: PayrollFullDay, val policyReferences: List<PayrollPolicyReference>)
@Serializable data class PayrollTimeSlice(val id: String, val provenanceId: String, val timesheetId: String, val timesheetVersion: Int,
    val siteId: String, val businessDate: String, val actualDate: String, val startMinute: Int, val endMinute: Int, val policyId: String,
    val before: PayrollBuckets, val deduction: PayrollBuckets, val after: PayrollBuckets, val includedInPeriod: Boolean)
@Serializable data class PayrollInstallment(val number: Int, val count: Int)
@Serializable data class PayrollAllocation(val id: String, val version: Int, val advanceId: String, val amountCents: Long,
    val adoptedAmountCents: Long?, val adoptedAt: Long?, val currentStatus: String, val observedAt: Long, val canOpenRecord: Boolean, val installment: PayrollInstallment?)
@Serializable data class PayrollPayment(val id: String, val version: Int, val kind: String, val status: String, val currency: String,
    val amountCents: Long, val paidOn: String, val method: String, val reversesPaymentId: String?, val createdAt: Long,
    val managementReference: String?, val managementReason: String?, val canReverse: Boolean) {
    fun validate(employee: Boolean) { invalid(id.isNotBlank() && currency == "SGD" && kind in listOf("payroll_payment", "payroll_reversal") && status in listOf("posted", "reversed")); payrollAmount(amountCents); payrollDate(paidOn); if (employee) invalid(managementReference == null && managementReason == null && !canReverse) }
}
@Serializable data class PayrollMutationResult(val entity: String, val id: String, val version: Int, val payrollId: String?, val reopenedPayrollId: String?) {
    fun validateAcknowledgement(expectedPayroll: String) { invalid(entity == "acknowledgement" && id.isNotBlank() && version > 0 && payrollId == expectedPayroll && reopenedPayrollId == null) }
}

suspend inline fun <reified T> WorkPassApi.payrollRead(company: String, view: String, params: Map<String, String?> = emptyMap()): T =
    payrollJson.decodeFromJsonElement(request("api/hr/payroll-settlement", query = mapOf("companyId" to company, "view" to view) + params))
suspend fun WorkPassApi.payrollConfiguration(company: String): PayrollConfiguration = payrollRead(company, "configuration")
suspend fun WorkPassApi.payrollSummaries(company: String, scope: String, period: String, status: String, page: Int): PayrollPage<PayrollSummary> =
    payrollRead(company, "payrolls", mapOf("scope" to scope, "period" to period.ifBlank { null }, "status" to status.ifBlank { null }, "page" to "$page", "pageSize" to "20"))
suspend fun WorkPassApi.payrollDetail(company: String, scope: String, id: String): PayrollDetail = payrollRead(company, "payroll", mapOf("scope" to scope, "id" to id))
suspend inline fun <reified T> WorkPassApi.payrollSection(company: String, scope: String, id: String, view: String, page: Int, calculation: String?, line: String? = null, provenance: String? = null): PayrollPage<T> =
    payrollRead(company, view, mapOf("scope" to scope, "id" to id, "calculationId" to calculation, "lineId" to line, "provenanceId" to provenance, "page" to "$page", "pageSize" to "20"))
suspend fun WorkPassApi.payrollAcknowledge(company: String, data: JsonObject): PayrollMutationResult = payrollJson.decodeFromJsonElement(request("api/hr/payroll-settlement", buildJsonObject { put("companyId", company); put("action", "acknowledge"); put("data", data) }))
suspend fun WorkPassApi.payrollReceipt(company: String, requestKey: String): PayrollMutationResult = payrollRead(company, "receipt", mapOf("requestKey" to requestKey))
