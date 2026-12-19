package com.workpasshub.android.data.workquantity

import com.workpasshub.android.data.*
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.*
import java.math.BigInteger

val quantityJson = Json { ignoreUnknownKeys = true }

@Serializable data class QuantityFraction(val numerator: Long, val denominator: Long) {
    fun valid() = numerator >= 0 && denominator > 0
    fun exact(): String {
        require(valid()) { "invalid_response" }
        val divisor = BigInteger.valueOf(numerator).gcd(BigInteger.valueOf(denominator)).toLong()
        val n = numerator / divisor; val d = denominator / divisor
        return if (d == 1L) "$n" else "$n/$d"
    }
}
@Serializable data class QuantityBuckets(val normal: Int, val early_ot: Int, val late_ot: Int, val rest_day: Int, val public_holiday: Int) {
    fun entries() = listOf("normal" to normal, "early_ot" to early_ot, "late_ot" to late_ot, "rest_day" to rest_day, "public_holiday" to public_holiday)
    fun valid() = entries().all { it.second >= 0 }
}
@Serializable data class QuantityPeriod(val startOn: String, val endOn: String)
@Serializable data class QuantitySite(val siteId: String, val normalMinutes: Int, val overtimeMinutes: Int, val timesheetIds: List<String>)
@Serializable data class QuantityDay(val date: String, val normalMinutes: Int, val overtimeMinutes: Int, val timesheetIds: List<String>, val sites: List<QuantitySite>)
@Serializable data class QuantityRichMetrics(val buckets: QuantityBuckets, val lateArrivalMinutes: Int, val earlyDepartureMinutes: Int)
@Serializable data class QuantityRichDay(val businessDate: String, val calculationId: String, val actualDates: List<String>, val timesheetIds: List<String>, val status: String, val reasonCodes: List<String>, val raw: QuantityRichMetrics?, val counted: QuantityRichMetrics?)
@Serializable data class QuantitySession(val key: String, val businessDate: String, val siteId: String, val actualDates: List<String>, val timesheetIds: List<String>, val approvedMinutes: Int)
@Serializable data class QuantitySources(val period: QuantityPeriod, val days: List<QuantityDay>, val richDays: List<QuantityRichDay>, val sessions: List<QuantitySession>, val reasonCodes: List<String>)
@Serializable data class QuantityStep(
    val id: String, val kind: String, val sourceMetric: String, val thresholdMinutes: Int, val excludeThreshold: Boolean,
    val segmentMinutes: Int, val segmentMode: String, val deductMinutesPerSegment: Int,
    val maximumDeductionMinutes: Int?, val targetOrder: List<String>,
)
@Serializable data class QuantityPolicyReference(
    val kind: String, val id: String, val key: String, val revision: Int, val code: String, val name: String,
    val effectiveFrom: String, val effectiveUntil: String?, val basis: String? = null, val steps: List<QuantityStep>? = null,
    val allowance: QuantityAllowanceExplanation? = null,
)
/** Safe fields frozen with the statement; this is not a live policy definition or rate lookup. */
@Serializable data class QuantityAllowanceExplanation(
    val measurement: String, val unit: String, val occurrence: String, val perSite: Boolean, val minimumMinutes: Int,
    val dayMode: String, val dailyMinutes: Int, val fixedPeriod: String, val proration: String,
    val maximumQuantity: QuantityFraction?, val stackingGroup: String, val allowStacking: Boolean,
)
@Serializable data class QuantityTrace(
    val code: String, val ruleId: String, val date: String, val inputMinutes: Int? = null, val segmentCount: Int? = null,
    val requestedMinutes: Long? = null, val appliedMinutes: Long? = null, val unappliedMinutes: Long? = null, val bucket: String? = null,
)
@Serializable data class QuantityAdjustment(val policyId: String, val businessDate: String, val calculationId: String, val timesheetIds: List<String>, val before: QuantityBuckets, val remaining: QuantityBuckets, val deductedMinutes: Long, val unappliedMinutes: Long, val trace: List<QuantityTrace>)
@Serializable data class QuantityRate(val currency: String, val minorUnits: Long, val per: QuantityFraction)
@Serializable data class QuantityAllowance(
    val policyId: String, val code: String, val name: String, val date: String, val occurrenceKey: String,
    val timesheetIds: List<String>, val unit: String, val quantity: QuantityFraction, val rate: QuantityRate?,
    val rateVisibility: String, val amountStatus: String, val amountMinorUnits: Long?,
)
@Serializable data class QuantityIssue(val code: String, val date: String?, val policyId: String?)
@Serializable data class QuantitySourceReference(val type: String, val id: String, val date: String, val version: Int?, val canOpen: Boolean) {
    val mayOpen: Boolean get() = canOpen && type in listOf("timesheet", "attendance_calculation")
}
@Serializable data class QuantityPreview(
    val personId: String, val personName: String, val period: QuantityPeriod, val timezone: String, val status: String,
    val sourceFingerprint: String, val sourceReferences: List<QuantitySourceReference>, val sources: QuantitySources,
    // Older saved snapshots are not supplemented with current policy information.
    val policyReferences: List<QuantityPolicyReference> = emptyList(),
    val adjustments: List<QuantityAdjustment>, val allowances: List<QuantityAllowance>, val blockers: List<QuantityIssue>, val warnings: List<QuantityIssue>,
    val sourceCurrent: Boolean, val canCreate: Boolean, val canonicalTimeChanged: Boolean, val payrollAdoption: String,
    // Missing legacy metadata stays absent; it has the original all-components semantics.
    val mode: String? = null,
)
@Serializable data class QuantitySummary(
    val id: String, val version: Int, val personId: String, val personName: String, val startOn: String, val endOn: String,
    val status: String, val createdAt: Long, val confirmedAt: Long?, val sourceCurrent: Boolean?, val canOpen: Boolean,
)
@Serializable data class QuantityStatement(
    val id: String, val version: Int, val personId: String, val personName: String, val startOn: String, val endOn: String,
    val status: String, val createdAt: Long, val confirmedAt: Long?, val sourceCurrent: Boolean, val canOpen: Boolean,
    val createdByName: String, val confirmedByName: String?, val replacesId: String?, val replacedById: String?, val reason: String?,
    val preview: QuantityPreview, val canConfirm: Boolean, val canCancel: Boolean, val canReplace: Boolean,
    val canReadCompleteSources: Boolean, val canReadRates: Boolean,
) {
    fun validate(expectedId: String, expectedPerson: String? = null) {
        require(id == expectedId && (expectedPerson == null || personId == expectedPerson) && version > 0) { "invalid_response" }
        require(preview.personId == personId && preview.period == QuantityPeriod(startOn, endOn) && preview.sources.period == preview.period) { "invalid_response" }
        require(preview.sourceCurrent == sourceCurrent && !preview.canonicalTimeChanged && preview.payrollAdoption == "not_implemented" && !preview.canCreate) { "invalid_response" }
        require(preview.mode == null || preview.mode in listOf("all", "allowance_only")) { "invalid_response" }
        require(preview.mode != "allowance_only" || preview.adjustments.isEmpty()) { "invalid_response" }
        require(preview.adjustments.all { it.before.valid() && it.remaining.valid() && it.deductedMinutes >= 0 && it.unappliedMinutes >= 0 }) { "invalid_response" }
        require(preview.policyReferences.all { ref -> ref.allowance?.let { it.minimumMinutes >= 0 && it.dailyMinutes > 0 && it.maximumQuantity?.valid() != false } != false }) { "invalid_response" }
        require(preview.allowances.all { line ->
            line.quantity.valid() && line.amountStatus == "not_calculated" && line.amountMinorUnits == null &&
                (if (line.rateVisibility == "provided") canReadRates && line.rate?.let { it.minorUnits >= 0 && it.per.valid() && it.per.numerator > 0 } == true else line.rate == null)
        }) { "invalid_response" }
    }
}
@Serializable data class QuantityLimits(val maxPeriodDays: Int, val maxSources: Int, val maxLines: Int, val maxSteps: Int, val maxExamples: Int, val maxPageSize: Int)
@Serializable data class QuantityConfiguration(val canManage: Boolean, val canConfirm: Boolean, val canReadTeam: Boolean, val personId: String?, val timezone: String, val status: String, val unsupported: List<String>, val limits: QuantityLimits)

/** Read-only API surface: no policy/statement mutations are exposed by the mobile module. */
suspend inline fun <reified T> WorkPassApi.quantityRead(company: String, view: String, params: Map<String, String?> = emptyMap()): T =
    quantityJson.decodeFromJsonElement(request("api/hr/work-quantities", query = mapOf("companyId" to company, "view" to view) + params))
suspend fun WorkPassApi.quantityConfiguration(company: String): QuantityConfiguration = quantityRead(company, "configuration")
suspend fun WorkPassApi.quantityStatements(company: String, scope: String, status: String, page: Int): Page<QuantitySummary> {
    require(scope in listOf("mine", "team") && page > 0)
    return quantityRead(company, "statements", mapOf("scope" to scope, "status" to status.ifBlank { null }, "confirmedOnly" to "true", "page" to "$page", "pageSize" to "20"))
}
suspend fun WorkPassApi.quantityStatement(company: String, id: String): QuantityStatement = quantityRead(company, "statement", mapOf("id" to id))
suspend fun WorkPassApi.quantitySources(company: String, id: String, page: Int): Page<QuantitySourceReference> =
    quantityRead(company, "sources", mapOf("statementId" to id, "page" to "$page", "pageSize" to "20"))
