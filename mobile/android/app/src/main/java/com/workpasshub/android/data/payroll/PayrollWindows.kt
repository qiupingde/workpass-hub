package com.workpasshub.android.data.payroll

import com.workpasshub.android.data.WorkPassApi
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.*
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId
import java.time.temporal.ChronoUnit

private fun checked(value: Boolean) = require(value) { "invalid_response" }
private const val MONTH_COMPONENT_LIMIT = 3_100_000_000L

/** V2 periods are explicit ranges. A posting month is never a substitute for coverage. */
@Serializable data class PayrollWindowPeriod(
    val kind: String, val windowId: String?, val startOn: String, val endOn: String,
    val postingMonth: String, val scheduledPayOn: String?, val naturalMonths: List<String>,
    val timezone: String, val fixedAllowancePosting: String?,
) {
    fun validate(mode: String) {
        val start = LocalDate.parse(startOn); val end = LocalDate.parse(endOn); val posting = YearMonth.parse(postingMonth)
        checked(start.year in 2000..2199 && end.year in 2000..2199 && posting.year in 2000..2199)
        checked(ChronoUnit.DAYS.between(start, end) in 0..30)
        val months = generateSequence(YearMonth.from(start)) { it.plusMonths(1) }.takeWhile { it <= YearMonth.from(end) }.map { it.toString() }.toList()
        checked(months.size in 1..3 && naturalMonths == months)
        ZoneId.of(timezone)
        when (kind) {
            "regular_window" -> {
                checked(mode == "source" && !windowId.isNullOrBlank() && fixedAllowancePosting == "month_end")
                val payOn = LocalDate.parse(requireNotNull(scheduledPayOn) { "invalid_response" }); checked(payOn.year in 2000..2199)
            }
            "legacy_month", "source_month" -> {
                checked((kind == "legacy_month") == (mode == "legacy_manual"))
                checked(windowId == null && scheduledPayOn == null && fixedAllowancePosting == null)
                checked(start == posting.atDay(1) && end == posting.atEndOfMonth())
            }
            "adjustment_payable" -> {
                checked(mode == "legacy_manual" && windowId == null && fixedAllowancePosting == null)
                val payOn = LocalDate.parse(requireNotNull(scheduledPayOn) { "invalid_response" }); checked(payOn.year in 2000..2199)
            }
            else -> checked(false)
        }
    }
}

@Serializable data class PayrollWindowCumulative(val exactMinorUnits: PayrollExactFraction, val roundedCents: Long) {
    fun validate() { exactMinorUnits.validate(); checked(roundedCents in 0..MONTH_COMPONENT_LIMIT) }
}
@Serializable data class PayrollWindowCurrent(
    val exactMinorUnits: PayrollExactFraction, val standaloneRoundedCents: Long,
    val allocatedCents: Long, val roundingAdjustmentCents: Long,
) {
    fun validate() {
        exactMinorUnits.validate(); payrollAmount(standaloneRoundedCents); payrollAmount(allocatedCents)
        checked(roundingAdjustmentCents in -1..1)
        checked(allocatedCents - standaloneRoundedCents == roundingAdjustmentCents)
    }
}
@Serializable data class PayrollWindowRounding(
    val basis: String, val naturalMonth: String, val componentKey: String, val rounding: String,
    val disclosure: String, val prior: PayrollWindowCumulative?, val current: PayrollWindowCurrent,
    val cumulative: PayrollWindowCumulative?, val allocationId: String?,
) {
    fun validate(employee: Boolean) {
        checked(basis == "monthly_component_cumulative" && componentKey.isNotBlank())
        checked(YearMonth.parse(naturalMonth).year in 2000..2199 && rounding in setOf("half_up", "down", "up"))
        current.validate(); checked(allocationId == null || allocationId.isNotBlank())
        checked(when (rounding) { "down" -> current.roundingAdjustmentCents in 0..1; "up" -> current.roundingAdjustmentCents in -1..0; else -> current.roundingAdjustmentCents in -1..1 })
        if (employee) checked(disclosure == "current_only" && prior == null && cumulative == null)
        else {
            checked(disclosure == "complete")
            requireNotNull(prior) { "invalid_response" }.validate(); requireNotNull(cumulative) { "invalid_response" }.validate()
        }
    }
}
@Serializable data class PayrollWindowRoundingAllocation(
    val id: String, val kind: String, val payrollId: String, val lineId: String, val createdAt: Long,
    val reversesId: String?, val rounding: PayrollWindowRounding,
) {
    fun validate(expected: String, employee: Boolean) {
        checked(id.isNotBlank() && payrollId == expected && lineId.isNotBlank() && createdAt > 0)
        checked(kind in setOf("allocation", "reversal"))
        checked(if (kind == "reversal") !reversesId.isNullOrBlank() else reversesId == null)
        rounding.validate(employee)
    }
}
@Serializable data class PayrollWindowDeferredAllowance(
    val statementId: String, val code: String, val label: String, val occurrenceKey: String,
    val naturalMonth: String, val reasonCode: String, val canOpenRecord: Boolean,
) {
    fun validate() {
        checked(statementId.isNotBlank() && code.isNotBlank() && occurrenceKey.isNotBlank())
        checked(YearMonth.parse(naturalMonth).year in 2000..2199)
        checked(reasonCode == "payroll_fixed_allowance_waits_month_end")
    }
}

/** Explicit wire-to-domain boundary. V1 keeps its original full-month deserializer/validator.
 * Internal range fields are transient and cannot be injected through the V1 JSON. */
internal fun payrollWindowsDomain(value: JsonElement, detail: Boolean): Pair<JsonObject, PayrollWindowPeriod> {
    val row = value.jsonObject
    checked(row["representation"]?.jsonPrimitive?.content == "payroll_windows_v2")
    val adjustmentRepresentation = row["settlementRepresentation"]?.jsonPrimitive?.content
    checked(adjustmentRepresentation == null || adjustmentRepresentation in setOf("adjustments_v3", "published_financial_v4"))
    val period = payrollJson.decodeFromJsonElement<PayrollWindowPeriod>(requireNotNull(row["period"]) { "invalid_response" })
    period.validate(requireNotNull(row["mode"]?.jsonPrimitive?.content) { "invalid_response" })
    if (period.kind == "adjustment_payable") checked(adjustmentRepresentation == "adjustments_v3")
    return buildJsonObject {
        row.forEach { (key, item) -> if (key !in setOf("period", "periodDetails")) put(key, item) }
        put("period", period.postingMonth)
        if (detail) put("periodDetails", payrollJson.encodeToJsonElement(PayrollPeriod(period.postingMonth, period.startOn, period.endOn, period.timezone)))
    } to period
}
internal fun payrollWindowsSummary(value: JsonElement): PayrollSummary {
    val (row, period) = payrollWindowsDomain(value, false)
    return payrollJson.decodeFromJsonElement<PayrollSummary>(row).copy(windowPeriod = period)
}
internal fun payrollWindowsDetail(value: JsonElement): PayrollDetail {
    val (row, period) = payrollWindowsDomain(value, true)
    if (row["settlementRepresentation"]?.jsonPrimitive?.contentOrNull == "published_financial_v4") {
        checked(row.containsKey("paymentCount") && row.containsKey("paymentCountAsOf") && row.containsKey("publishedFinancialSnapshot"))
    }
    val rounding = requireNotNull(row["roundingAllocationCount"]?.jsonPrimitive?.intOrNull) { "invalid_response" }
    val deferred = requireNotNull(row["deferredAllowanceCount"]?.jsonPrimitive?.intOrNull) { "invalid_response" }
    checked(rounding >= 0 && deferred >= 0)
    val representation = row["settlementRepresentation"]?.jsonPrimitive?.content
    val settlement = row["adjustmentSettlement"]?.takeUnless { it is JsonNull }?.let { payrollJson.decodeFromJsonElement<AdjustmentSettlement>(it) }
    val caseId = row["adjustmentCaseId"]?.jsonPrimitive?.contentOrNull
    checked((settlement == null && caseId == null) || representation in setOf("adjustments_v3", "published_financial_v4"))
    val financial = row["publishedFinancialSnapshot"]?.takeUnless { it is JsonNull }?.let { payrollJson.decodeFromJsonElement<PublishedFinancialSnapshot>(it) }
    val printRaw = row["canPrintEmployeePayslip"] as? JsonPrimitive
    val printCapability = if (printRaw != null && !printRaw.isString) printRaw.booleanOrNull ?: false else false
    val countAsOf = row["paymentCountAsOf"]?.jsonPrimitive?.longOrNull
    return payrollJson.decodeFromJsonElement<PayrollDetail>(row).copy(publishedFinancialSnapshot = financial, paymentCountAsOf = countAsOf, canPrintEmployeePayslip = printCapability, windowPeriod = period, roundingAllocationCount = rounding, deferredAllowanceCount = deferred,
        settlementRepresentation = representation, adjustmentSettlement = settlement, adjustmentCaseId = caseId)
}
suspend inline fun <reified T> WorkPassApi.payrollWindowsRead(company: String, view: String, params: Map<String, String?> = emptyMap()): T {
    val employee = params["scope"] == "mine"
    val value = try { request("api/hr/payroll-windows", query = mapOf("companyId" to company, "view" to view, "settlementRepresentation" to if (employee) "published_financial_v4" else "adjustments_v3") + params) }
    catch (e: com.workpasshub.android.data.ApiException) {
        if (employee && (e.status == 400 || e.reasonCode == "payroll_upgrade_required")) throw com.workpasshub.android.data.ApiException("payroll_upgrade_required", e.status)
        throw e
    }
    return payrollJson.decodeFromJsonElement(value)
}
internal fun requirePublicPayroll(row: JsonObject) {
    if (row["settlementRepresentation"]?.jsonPrimitive?.contentOrNull != "published_financial_v4" || row["publicVersionBasis"]?.jsonPrimitive?.contentOrNull != "payroll_publication_revision")
        throw com.workpasshub.android.data.ApiException("payroll_upgrade_required")
}
suspend fun WorkPassApi.payrollWindowsConfiguration(company: String): PayrollConfiguration {
    val value = payrollWindowsRead<JsonObject>(company, "configuration")
    checked(value["representation"]?.jsonPrimitive?.content == "payroll_windows_v2")
    checked(value["settlementRepresentation"]?.jsonPrimitive?.content in setOf(null, "adjustments_v3"))
    checked(value["supportedKinds"] == buildJsonArray { add("regular") } && value["allowancePosting"] == buildJsonArray { add("month_end") })
    val limits = requireNotNull(value["limits"]?.jsonObject) { "invalid_response" }
    checked(limits["maxNaturalMonths"]?.jsonPrimitive?.intOrNull == 3 && limits["maxMonthlyComponentCents"]?.jsonPrimitive?.longOrNull == MONTH_COMPONENT_LIMIT)
    return payrollJson.decodeFromJsonElement(value)
}
suspend fun WorkPassApi.payrollWindowsSummaries(company: String, scope: String, month: String, status: String, page: Int): PayrollPage<PayrollSummary> {
    val raw = payrollWindowsRead<JsonObject>(company, "payrolls", mapOf("scope" to scope, "postingMonth" to month.ifBlank { null }, "status" to status.ifBlank { null }, "page" to "$page", "pageSize" to "20"))
    if (scope == "mine") requirePublicPayroll(raw)
    val rows = payrollJson.decodeFromJsonElement<PayrollPage<JsonObject>>(raw)
    if (scope == "mine") rows.items.forEach(::requirePublicPayroll)
    val legacy = if (scope == "mine") requireNotNull(raw["unsupportedLegacyCount"]?.jsonPrimitive?.intOrNull) { "invalid_response" } else 0
    checked(legacy >= 0)
    return PayrollPage(rows.items.map(::payrollWindowsSummary), rows.total, rows.page, rows.pageSize, legacy)
}
suspend fun WorkPassApi.payrollWindowsDetail(company: String, scope: String, id: String): PayrollDetail {
    val row = payrollWindowsRead<JsonObject>(company, "payroll", mapOf("scope" to scope, "id" to id))
    if (scope == "mine") requirePublicPayroll(row)
    return payrollWindowsDetail(row)
}
suspend inline fun <reified T> WorkPassApi.payrollWindowsSection(company: String, scope: String, id: String, view: String, page: Int, calculation: String?, line: String? = null, provenance: String? = null, expectedPublicationId: String? = null, expectedPublicationContentVersion: Int? = null, expectedPayrollVersion: Int? = null): PayrollPage<T> {
    val value = payrollWindowsRead<JsonObject>(company, view, mapOf("scope" to scope, "id" to id, "calculationId" to calculation, "lineId" to line, "provenanceId" to provenance, "expectedPublicationId" to expectedPublicationId, "expectedPublicationContentVersion" to expectedPublicationContentVersion?.toString(), "expectedPayrollVersion" to expectedPayrollVersion?.toString(), "page" to "$page", "pageSize" to "20"))
    verifyPayrollSectionStamp(value, id, calculation, expectedPublicationId, expectedPublicationContentVersion, expectedPayrollVersion)
    if (scope == "mine" && value["settlementRepresentation"]?.jsonPrimitive?.contentOrNull != "published_financial_v4") throw com.workpasshub.android.data.ApiException("payroll_upgrade_required")
    if (view == "lines") require(value["items"]?.jsonArray?.all { it.jsonObject.containsKey("windowRounding") } == true) { "invalid_response" }
    return payrollJson.decodeFromJsonElement(value)
}
@Serializable data class HistoricalPayrollAllocation(val id: String, val advanceId: String, val amountCents: Long, val adoptedAt: Long) {
    fun validate() { checked(id.isNotBlank() && advanceId.isNotBlank() && adoptedAt > 0); payrollAmount(amountCents) }
}
suspend fun WorkPassApi.payrollHistoricalAllocations(company: String, id: String, page: Int, calculation: String?, expectedPublicationId: String? = null, expectedPublicationContentVersion: Int? = null): PayrollPage<HistoricalPayrollAllocation> {
    val value = payrollWindowsRead<JsonObject>(company, "historicalAllocations", mapOf("scope" to "mine", "id" to id, "calculationId" to calculation, "expectedPublicationId" to expectedPublicationId, "expectedPublicationContentVersion" to expectedPublicationContentVersion?.toString(), "page" to "$page", "pageSize" to "20"))
    verifyPayrollSectionStamp(value, id, calculation, expectedPublicationId, expectedPublicationContentVersion, null)
    checked(value["basis"]?.jsonPrimitive?.contentOrNull == "payroll_approval_snapshot" && value["settlementRepresentation"]?.jsonPrimitive?.contentOrNull == "published_financial_v4")
    return payrollJson.decodeFromJsonElement<PayrollPage<HistoricalPayrollAllocation>>(value).also { it.items.forEach(HistoricalPayrollAllocation::validate) }
}

/** A server that ignores the binding is treated as incompatible, not trusted. */
fun verifyPayrollSectionStamp(value: JsonObject, id: String, calculation: String?, publicationId: String?, contentVersion: Int?, payrollVersion: Int?) {
    if ((publicationId == null) != (contentVersion == null) || (publicationId != null && payrollVersion != null)) throw com.workpasshub.android.data.ApiException("payroll_upgrade_required")
    if (publicationId == null && payrollVersion == null) return
    val stamp = value["sectionReadStamp"] as? JsonObject ?: throw com.workpasshub.android.data.ApiException("payroll_upgrade_required")
    val matches = stamp["payrollId"]?.jsonPrimitive?.contentOrNull == id &&
        (calculation == null || stamp["calculationId"]?.jsonPrimitive?.contentOrNull == calculation) &&
        if (publicationId != null) contentVersion != null && stamp["publicationId"]?.jsonPrimitive?.contentOrNull == publicationId && stamp["publicationContentVersion"]?.jsonPrimitive?.intOrNull == contentVersion
        else stamp["payrollVersion"]?.jsonPrimitive?.intOrNull == payrollVersion
    if (!matches) throw com.workpasshub.android.data.ApiException("payroll_upgrade_required")
}
suspend fun WorkPassApi.payrollWindowsAcknowledge(company: String, data: JsonObject): PayrollMutationResult =
    payrollJson.decodeFromJsonElement(request("api/hr/payroll-windows", buildJsonObject { put("companyId", company); put("action", "acknowledge"); put("data", data) }))
suspend fun WorkPassApi.payrollWindowsReceipt(company: String, requestKey: String): PayrollMutationResult = payrollWindowsRead(company, "receipt", mapOf("requestKey" to requestKey))
