package com.workpasshub.android.data.entitlement

import com.workpasshub.android.data.*
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.*
import java.time.LocalDate

val entitlementJson = Json { ignoreUnknownKeys = true; encodeDefaults = true }
private const val MAX_TICKS = 9007199254740991L

/** A day is two half-day ticks, never a number of working minutes. */
fun entitlementScale(unit: String, scale: Int) = (unit == "minute" && scale == 1) || (unit == "day" && scale == 2)
fun entitlementTicks(unit: String, scale: Int, ticks: Long, signed: Boolean = false) {
    require(entitlementScale(unit, scale) && ticks in (if (signed) -MAX_TICKS else 0L)..MAX_TICKS) { "invalid_response" }
}
fun entitlementNumber(ticks: Long, scale: Int): String {
    require(scale in 1..2 && ticks in -MAX_TICKS..MAX_TICKS) { "invalid_response" }
    if (scale == 1 || ticks % scale == 0L) return "${ticks / scale}"
    val absolute = kotlin.math.abs(ticks)
    return "${if (ticks < 0) "-" else ""}${absolute / scale}.5"
}
internal fun entitlementDate(value: String) { require(runCatching { LocalDate.parse(value).toString() == value }.getOrDefault(false)) { "invalid_response" } }
internal fun entitlementMode(mode: String?, rosterV2: Boolean): Boolean {
    require(mode == null || mode == "fixed" || (mode == "roster" && rosterV2)) { "leave_format_unsupported" }
    return mode == "roster"
}
@Serializable data class EntitlementQuantity(val unit: String, val ticksPerUnit: Int, val ticks: Long) {
    fun validate() = entitlementTicks(unit, ticksPerUnit, ticks)
}
@Serializable data class EntitlementCarryRule(val enabled: Boolean, val ratioBasisPoints: Int, val capTicks: Long?, val validMonths: Int, val maxGenerations: Int)
@Serializable data class EntitlementFundingDefinition(val kind: String, val unit: String)
@Serializable data class EntitlementPolicyReference(
    val id: String, val key: String, val code: String, val name: String, val revision: Int,
    val unit: String, val ticksPerUnit: Int, val entitlementMode: String, val funding: EntitlementFundingDefinition,
    val calculationMode: String? = null, val nameTranslations: Map<String, String> = emptyMap(),
)
@Serializable data class EntitlementLimits(val pageSize: Int, val maxPageSize: Int, val maxLotsPerOperation: Int, val maxAllocationsPerRequest: Int, val maxLegacyYears: Int, val maxAutomaticPeriods: Int)
@Serializable data class EntitlementConfiguration(
    val canManage: Boolean, val canReviewRevocations: Boolean, val personId: String?, val timezone: String,
    val today: String, val policies: List<EntitlementPolicyReference>, val limits: EntitlementLimits,
)
@Serializable data class EntitlementAccount(
    val id: String, val personId: String, val personName: String, val policyKey: String, val policyName: String,
    val unit: String, val ticksPerUnit: Int, val version: Int, val asOf: String,
    val grantedTicks: Long, val reservedTicks: Long, val usedTicks: Long, val expiredTicks: Long,
    val revokedTicks: Long, val transferredOutTicks: Long, val availableTicks: Long, val futureTicks: Long,
    val dueExpiryTicks: Long, val accrualDueTicks: Long, val settlementDueYears: List<Int>,
    val legacyPolicyKey: String?, val automaticGrantStartOn: String, val canAccrue: Boolean, val canMaintain: Boolean,
    val policyNameTranslations: Map<String, String> = emptyMap(),
    val calculationMode: String? = null,
) {
    fun validate(expectedId: String? = null, person: String? = null, rosterV2: Boolean = false) {
        require(id.isNotBlank() && (expectedId == null || id == expectedId) && (person == null || personId == person) && version > 0) { "invalid_response" }
        entitlementMode(calculationMode, rosterV2)
        listOf(grantedTicks, reservedTicks, usedTicks, expiredTicks, revokedTicks, transferredOutTicks, availableTicks, futureTicks, dueExpiryTicks, accrualDueTicks).forEach { entitlementTicks(unit, ticksPerUnit, it) }
        entitlementDate(asOf)
    }
}
@Serializable data class EntitlementSource(
    val kind: String, val label: String, val businessDate: String?, val holidayOn: String?, val calculationId: String?,
    val legacyBalanceId: String?, val requestId: String?, val canOpenRecord: Boolean, val sourceCurrent: Boolean?, val verifiedRawPhMinutes: Int?,
)
@Serializable data class EntitlementLot(
    val id: String, val accountId: String, val version: Int, val unit: String, val ticksPerUnit: Int,
    val validFrom: String, val expiresOn: String?, val grantedTicks: Long, val reservedTicks: Long, val usedTicks: Long,
    val expiredTicks: Long, val revokedTicks: Long, val transferredOutTicks: Long, val availableTicks: Long,
    val status: String, val parentLotId: String?, val carryGeneration: Int, val source: EntitlementSource,
    val policyRevision: Int, val createdAt: Long, val managementReason: String?, val canReverse: Boolean,
    val calculationMode: String? = null,
) {
    fun validate(account: String, expectedMode: String? = null, rosterV2: Boolean = false) {
        require(id.isNotBlank() && accountId == account && version > 0 && status in listOf("active", "reversed")) { "invalid_response" }
        require(entitlementMode(calculationMode, rosterV2) == entitlementMode(expectedMode, rosterV2)) { "leave_format_unsupported" }
        listOf(grantedTicks, reservedTicks, usedTicks, expiredTicks, revokedTicks, transferredOutTicks, availableTicks).forEach { entitlementTicks(unit, ticksPerUnit, it) }
        entitlementDate(validFrom); expiresOn?.let(::entitlementDate)
    }
}
@Serializable data class EntitlementCycle(
    val id: String, val accountId: String, val year: Int, val version: Int, val status: String,
    val policyId: String, val policyRevision: Int, val carryRule: EntitlementCarryRule,
    val eligibleTicks: Long?, val carriedTicks: Long?, val expiredTicks: Long?, val settledAt: Long?,
    val calculationMode: String? = null,
) {
    fun validate(account: EntitlementAccount, rosterV2: Boolean = false) {
        require(id.isNotBlank() && accountId == account.id && version > 0 && status in listOf("open", "settled") && year in 2000..2199) { "invalid_response" }
        require(entitlementMode(calculationMode, rosterV2) == entitlementMode(account.calculationMode, rosterV2)) { "leave_format_unsupported" }
        require(carryRule.ratioBasisPoints in 0..10000 && carryRule.validMonths >= 0 && carryRule.maxGenerations >= 0) { "invalid_response" }
        listOf(carryRule.capTicks, eligibleTicks, carriedTicks, expiredTicks).filterNotNull().forEach { entitlementTicks(account.unit, account.ticksPerUnit, it) }
    }
}
@Serializable data class EntitlementLotDetail(val account: EntitlementAccount, val lot: EntitlementLot, val cycle: EntitlementCycle?, val applicabilityBasis: String?)
@Serializable data class EntitlementEvent(
    val id: String, val accountId: String, val lotId: String?, val kind: String, val unit: String, val ticksPerUnit: Int,
    val grantedDelta: Long, val reservedDelta: Long, val usedDelta: Long, val expiredDelta: Long,
    val revokedDelta: Long, val transferredOutDelta: Long, val requestId: String?, val relatedEventId: String?,
    val transferId: String?, val createdAt: Long, val description: String, val managementReason: String?,
    val calculationMode: String? = null,
) {
    fun validate(account: String, expectedMode: String? = null, rosterV2: Boolean = false) {
        require(id.isNotBlank() && accountId == account) { "invalid_response" }
        require(entitlementMode(calculationMode, rosterV2) == entitlementMode(expectedMode, rosterV2)) { "leave_format_unsupported" }
        listOf(grantedDelta, reservedDelta, usedDelta, expiredDelta, revokedDelta, transferredOutDelta).forEach { entitlementTicks(unit, ticksPerUnit, it, signed = true) }
    }
}
@Serializable data class LeaveFundingAllocation(val lotId: String?, val pendingAccrualPeriod: String?, val date: String, val ticks: Long, val validFrom: String, val expiresOn: String?)
@Serializable data class LeaveFunding(
    val kind: String, val accountId: String?, val unit: String, val ticksPerUnit: Int, val requiredTicks: Long,
    val availableTicks: Long, val postedAvailableTicks: Long, val accrualDueTicks: Long, val coverageMinutes: Int,
    val allocations: List<LeaveFundingAllocation>, val fingerprint: String, val blockers: List<String>,
) {
    fun validate(coverage: Int? = null, saved: Boolean = false) {
        require(kind == "entitlement_lots" && fingerprint.isNotBlank() && coverageMinutes >= 0 && (coverage == null || coverage == coverageMinutes)) { "invalid_response" }
        listOf(requiredTicks, availableTicks, postedAvailableTicks, accrualDueTicks).forEach { entitlementTicks(unit, ticksPerUnit, it) }
        require(allocations.size <= 500) { "invalid_response" }
        allocations.forEach { entitlementTicks(unit, ticksPerUnit, it.ticks); entitlementDate(it.date); entitlementDate(it.validFrom); it.expiresOn?.let(::entitlementDate)
            require(if (saved) !it.lotId.isNullOrBlank() && it.pendingAccrualPeriod == null else !it.lotId.isNullOrBlank() || !it.pendingAccrualPeriod.isNullOrBlank()) { "invalid_response" }
        }
        if (saved) require(!accountId.isNullOrBlank() && allocations.fold(0L) { total, item -> Math.addExact(total, item.ticks) } == requiredTicks) { "invalid_response" }
    }
}
@Serializable data class LeaveRevocationSummary(val id: String, val status: String, val canOpen: Boolean)
@Serializable data class LeaveRevocation(
    val id: String, val requestId: String, val personId: String, val personName: String, val version: Int, val status: String,
    val requestedBy: String, val requestedAt: Long, val reason: String, val reviewedAt: Long?, val reviewReason: String?,
    val leaveStartOn: String, val leaveEndOn: String, val coverageMinutes: Int?, val refund: EntitlementQuantity?,
    val refundDestination: String, val expiredRefundTicks: Long?, val canReview: Boolean, val canCancel: Boolean, val blockers: List<String>,
    val quotaMode: String? = null, val calculationMode: String? = null, val segments: List<LeaveSegment>? = null,
) {
    fun validate(expected: String? = null, capability: LeaveFormatCapabilities? = null) {
        require(id.isNotBlank() && (expected == null || id == expected) && version > 0 && status in listOf("pending", "approved", "rejected", "cancelled")) { "invalid_response" }
        entitlementDate(leaveStartOn); entitlementDate(leaveEndOn); refund?.validate()
        require(coverageMinutes == null || coverageMinutes >= 0) { "invalid_response" }
        require(expiredRefundTicks == null || refund?.let { expiredRefundTicks in 0..it.ticks } == true) { "invalid_response" }
        if (calculationMode == "roster") {
            val parts = segments ?: throw IllegalArgumentException("invalid_response")
            val total = parts.sumOf { it.chargeMinutes.toLong() }
            require(total in 1..Int.MAX_VALUE.toLong() && (coverageMinutes == null || coverageMinutes.toLong() == total)) { "invalid_response" }
            val preview = LeavePreview(managed = true, canSubmit = false, calculationMode = "roster", policyId = "revocation", durationMinutes = total.toInt(), segments = parts)
            require(capability != null && rosterDisplaySegments(preview, capability, "roster", "revocation") != null) { "leave_format_unsupported" }
        } else require((calculationMode == null || calculationMode == "fixed") && segments.isNullOrEmpty()) { "leave_format_unsupported" }
    }
}
@Serializable data class EntitlementAccrualPeriod(val key: String, val validFrom: String, val expiresOn: String?, val ticks: Long, val immediatelyExpired: Boolean)
@Serializable data class EntitlementPerson(val id: String, val name: String, val personCode: String)
@Serializable data class EntitlementAccrualPreview(
    val canApply: Boolean, val blockers: List<String>, val fingerprint: String, val accountId: String?,
    val person: EntitlementPerson, val policy: EntitlementPolicyReference, val asOf: String,
    val totalTicks: Long, val periods: List<EntitlementAccrualPeriod>,
)
@Serializable data class EntitlementResult(val id: String, val version: Int)
@Serializable data class EntitlementLeaveReceipt(val id: String)

private const val ENDPOINT = "api/hr/leave-entitlements"
suspend fun WorkPassApi.entitlementConfiguration(company: String, rosterV2: Boolean = false): EntitlementConfiguration = entitlementJson.decodeFromJsonElement(request(ENDPOINT, query = mapOf("companyId" to company, "view" to "configuration"), rosterV2 = rosterV2))
suspend fun WorkPassApi.entitlementAccounts(company: String, person: String, page: Int, rosterV2: Boolean = false): Page<EntitlementAccount> = entitlementJson.decodeFromJsonElement(request(ENDPOINT, query = mapOf("companyId" to company, "view" to "accounts", "personId" to person, "page" to "$page", "pageSize" to "20"), rosterV2 = rosterV2))
suspend fun WorkPassApi.entitlementAccount(company: String, id: String, rosterV2: Boolean = false): EntitlementAccount = entitlementJson.decodeFromJsonElement(request(ENDPOINT, query = mapOf("companyId" to company, "view" to "account", "id" to id), rosterV2 = rosterV2))
suspend fun WorkPassApi.entitlementReceipt(company: String, key: String, rosterV2: Boolean = false): EntitlementResult = entitlementJson.decodeFromJsonElement(request(ENDPOINT, query = mapOf("companyId" to company, "view" to "receipt", "requestKey" to key), rosterV2 = rosterV2))
suspend fun WorkPassApi.entitlementLeaveReceipt(company: String, key: String, rosterV2: Boolean = false): EntitlementLeaveReceipt = entitlementJson.decodeFromJsonElement(request(ENDPOINT, query = mapOf("companyId" to company, "view" to "leaveReceipt", "requestKey" to key), rosterV2 = rosterV2))
suspend fun WorkPassApi.entitlementLot(company: String, id: String, rosterV2: Boolean = false): EntitlementLotDetail = entitlementJson.decodeFromJsonElement(request(ENDPOINT, query = mapOf("companyId" to company, "view" to "lot", "id" to id), rosterV2 = rosterV2))
suspend fun WorkPassApi.entitlementLots(company: String, account: String, page: Int, rosterV2: Boolean = false): Page<EntitlementLot> = entitlementJson.decodeFromJsonElement(request(ENDPOINT, query = mapOf("companyId" to company, "view" to "lots", "accountId" to account, "page" to "$page", "pageSize" to "20"), rosterV2 = rosterV2))
suspend fun WorkPassApi.entitlementLedger(company: String, account: String, page: Int, rosterV2: Boolean = false): Page<EntitlementEvent> = entitlementJson.decodeFromJsonElement(request(ENDPOINT, query = mapOf("companyId" to company, "view" to "ledger", "accountId" to account, "page" to "$page", "pageSize" to "20"), rosterV2 = rosterV2))
suspend fun WorkPassApi.entitlementCycles(company: String, account: String, page: Int, rosterV2: Boolean = false): Page<EntitlementCycle> = entitlementJson.decodeFromJsonElement(request(ENDPOINT, query = mapOf("companyId" to company, "view" to "cycles", "accountId" to account, "page" to "$page", "pageSize" to "20"), rosterV2 = rosterV2))
suspend fun WorkPassApi.entitlementRevocations(company: String, scope: String, page: Int, rosterV2: Boolean = false): Page<LeaveRevocation> {
    require(scope in listOf("mine", "review"))
    return entitlementJson.decodeFromJsonElement(request(ENDPOINT, query = mapOf("companyId" to company, "view" to "revocations", "scope" to scope, "page" to "$page", "pageSize" to "20"), rosterV2 = rosterV2))
}
suspend fun WorkPassApi.entitlementRevocation(company: String, id: String, rosterV2: Boolean = false): LeaveRevocation = entitlementJson.decodeFromJsonElement(request(ENDPOINT, query = mapOf("companyId" to company, "view" to "revocation", "id" to id), rosterV2 = rosterV2))
suspend fun WorkPassApi.entitlementAccrualPreview(company: String, person: String, policy: String, rosterV2: Boolean = false): EntitlementAccrualPreview = entitlementJson.decodeFromJsonElement(request(ENDPOINT, buildJsonObject {
    put("companyId", company); put("action", "accrual.preview"); put("data", buildJsonObject { put("personId", person); put("policyId", policy) })
}, rosterV2 = rosterV2))
suspend fun WorkPassApi.entitlementCommand(company: String, action: String, data: JsonObject, rosterV2: Boolean = false): EntitlementResult {
    require(action in setOf("accrual.apply", "revocation.request", "revocation.cancel", "revocation.review"))
    return entitlementJson.decodeFromJsonElement(request(ENDPOINT, buildJsonObject { put("companyId", company); put("action", action); put("data", data) }, rosterV2 = rosterV2))
}
