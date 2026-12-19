package com.workpasshub.android.data

import kotlinx.serialization.Serializable

@Serializable data class LeaveCalculationDefinition(
    val mode: String,
    val publicHolidays: String? = null,
    val breaks: String? = null,
    val restDays: String? = null,
    val halfDay: String? = null,
)
/** Coverage remains minutes; optional funding has its own independent day/minute unit. */
@Serializable data class LeavePolicyDefinition(
    val code: String, val name: String, val leaveType: String,
    val dailyMinutes: Int, val dayStartTime: String, val workWeek: List<Int> = emptyList(),
    val entitlementMode: String, val annualGrantMinutes: Int = 0, val monthlyAccrualMinutes: Int = 0,
    val allowNegative: Boolean = false, val allowedUnits: List<String> = emptyList(),
    val quotaMode: String? = null,
    val funding: com.workpasshub.android.data.entitlement.EntitlementFundingDefinition? = null,
    val nameTranslations: Map<String, String> = emptyMap(),
    val calculation: LeaveCalculationDefinition? = null,
)
@Serializable data class LeavePolicy(
    val id: String, val key: String, val revision: Int, val version: Int,
    val status: String, val isCurrent: Boolean, val definition: LeavePolicyDefinition,
    val availability: LeavePolicyAvailability? = null,
)
@Serializable data class LeavePolicyAvailability(val asOf: String, val reasons: List<String> = emptyList())
@Serializable data class LeaveMedicalEvidenceRule(val requiredBeforeFinalApproval: Boolean = false, val dueOn: String? = null)
@Serializable data class LeaveCompanyCalendar(
    val timezone: String = "Asia/Singapore", val holidays: List<String> = emptyList(),
    val workingDates: List<String> = emptyList(), val version: Int = 0,
)
@Serializable data class LeaveConfiguration(
    val managed: Boolean = false, val canManage: Boolean = false, val personId: String? = null,
    val canReview: Boolean = false,
    val policies: List<LeavePolicy> = emptyList(), val calendar: LeaveCompanyCalendar = LeaveCompanyCalendar(),
) {
    val availablePolicies: List<LeavePolicy> get() = selectablePolicies(null)
    fun selectablePolicies(capability: LeaveFormatCapabilities?): List<LeavePolicy> = policies.filter { it.status == "published" && it.isCurrent && ((it.definition.calculation == null || it.definition.calculation.mode == "fixed") || (it.definition.calculation.mode == "roster" && capability?.rosterSubmit == true && it.id in capability.rosterPolicyIds)) }
    val hasUnsupportedPolicies: Boolean get() = policies.any { it.status == "published" && it.isCurrent && it.definition.calculation != null && it.definition.calculation.mode != "fixed" }
}
@Serializable data class LeaveSegment(val date: String, val startMinute: Int, val endMinute: Int, val chargeMinutes: Int, val businessDate: String? = null)
@Serializable data class LeaveApprover(
    val userId: String, val name: String, val decision: String,
    val reason: String? = null, val decidedAt: Long? = null,
)
@Serializable data class LeaveApprovalStage(
    val index: Int, val name: String, val mode: String,
    val approvers: List<LeaveApprover> = emptyList(), val status: String,
    val nameTranslations: Map<String, String> = emptyMap(),
)
/** Read-only explanation of the route selected from authoritative server-side applicant facts. */
@Serializable data class LeaveWorkflowCondition(
    val field: String, val values: List<String> = emptyList(),
    val actual: List<String> = emptyList(), val matched: Boolean,
)
@Serializable data class LeaveWorkflowMatch(
    val routeIndex: Int, val routeName: String, val fallback: Boolean, val mode: String,
    val conditions: List<LeaveWorkflowCondition> = emptyList(),
    val routeNameTranslations: Map<String, String> = emptyMap(),
) {
    /** Structural checks only: route selection and all/any evaluation stay on the server. */
    fun validate() {
        require(routeIndex > 0 && routeName.isNotBlank() && mode in setOf("all", "any")) { "invalid_response" }
        conditions.forEach { condition ->
            require(condition.field.isNotBlank() && condition.values.none { it.isBlank() } && condition.actual.none { it.isBlank() }) { "invalid_response" }
        }
    }
}
@Serializable data class LeaveEligibilityBlocker(val index: Int, val code: String)
@Serializable data class LeaveYearBreakdown(val year: Int, val chargeMinutes: Int, val availableMinutes: Int)
@Serializable data class LeavePreview(
    val managed: Boolean, val canSubmit: Boolean, val blockers: List<String> = emptyList(),
    val eligibilityBlockers: List<LeaveEligibilityBlocker> = emptyList(),
    val blockerCodes: List<LeaveEligibilityBlocker> = emptyList(),
    val calculationMode: String? = null,
    val payrollProtected: Boolean = false,
    val employmentEndConflict: Boolean = false,
    val policyId: String? = null, val policyName: String? = null, val policyRevision: Int? = null,
    val workflowId: String? = null, val workflowRevision: Int? = null, val routeName: String? = null,
    val durationMinutes: Int, val dailyMinutes: Int? = null, val year: Int? = null,
    val segments: List<LeaveSegment> = emptyList(), val availableMinutes: Int? = null,
    val yearBreakdown: List<LeaveYearBreakdown>? = null,
    val quotaMode: String? = null,
    val stages: List<LeaveApprovalStage> = emptyList(),
    val funding: com.workpasshub.android.data.entitlement.LeaveFunding? = null,
    val previewFingerprint: String? = null,
    val dayExplanations: List<com.workpasshub.android.data.holiday.LeaveDayExplanation>? = null,
    val workflowMatch: LeaveWorkflowMatch? = null,
    val policyNameTranslations: Map<String, String> = emptyMap(),
    val workflowName: String? = null, val workflowNameTranslations: Map<String, String> = emptyMap(),
    val medicalEvidence: LeaveMedicalEvidenceRule? = null,
)

/** Old previews may omit these fields. New explanations must cover every requested date, including exclusions. */
fun LeavePreview.validateFor(draft: LeaveDraft, capability: LeaveFormatCapabilities? = null, policyMode: String? = null) {
    if (calculationMode == "roster") {
        val selectedPolicy = draft.policyId ?: throw IllegalArgumentException("leave_format_unsupported")
        require(capability?.rosterSubmit == true && selectedPolicy in capability.rosterPolicyIds && rosterDisplaySegments(this, capability, policyMode, selectedPolicy) != null) { "leave_format_unsupported" }
    } else {
        require(calculationMode == null || calculationMode == "fixed") { "leave_format_unsupported" }
        require(segments.all { it.businessDate == null }) { "leave_format_unsupported" }
    }
    require(durationMinutes >= 0) { "invalid_response" }
    yearBreakdown?.let { entries ->
        require(calculationMode == "roster" && entries.size in 1..2 && entries.all { it.year in 2000..2199 && it.chargeMinutes > 0 } && entries.zipWithNext().all { (a,b) -> a.year < b.year } && entries.sumOf { it.chargeMinutes.toLong() } == durationMinutes.toLong()) { "invalid_response" }
    }
    if (managed && policyId != null) require(policyId == draft.policyId) { "invalid_response" }
    previewFingerprint?.let { require(it.isNotBlank()) { "invalid_response" } }
    workflowMatch?.let { match ->
        match.validate()
        routeName?.let { require(it == match.routeName) { "invalid_response" } }
    }
    dayExplanations?.let { days ->
        val start = java.time.LocalDate.parse(draft.startOn); val end = java.time.LocalDate.parse(draft.endOn)
        require(java.time.temporal.ChronoUnit.DAYS.between(start, end) in 0..30) { "invalid_response" }
        val expected = generateSequence(start) { it.plusDays(1).takeIf { value -> value <= end } }.map { it.toString() }.toSet()
        require(days.size == expected.size && days.map { it.date }.toSet() == expected) { "invalid_response" }
        days.forEach { it.validate() }
        if (days.any { it.chargeStatus !in listOf("included", "excluded") || it.calendar.holiday == null || it.calendar.workingOverride == null }) require(!canSubmit) { "invalid_response" }
    }
    funding?.validate(durationMinutes)
}
@Serializable data class LeaveLedgerEntry(
    val id: String, val kind: String, val minutes: Int, val reason: String,
    val requestId: String? = null, val createdAt: Long,
)
@Serializable data class LeaveBalance(
    val personId: String, val personName: String, val policyId: String, val policyKey: String,
    val policyName: String, val policyCode: String, val year: Int, val dailyMinutes: Int,
    val grantedMinutes: Int, val accruedMinutes: Int, val adjustedMinutes: Int,
    val reservedMinutes: Int, val usedMinutes: Int, val accrualDueMinutes: Int,
    val availableMinutes: Int, val version: Int, val ledger: List<LeaveLedgerEntry> = emptyList(),
    val quotaMode: String? = null,
    val policyNameTranslations: Map<String, String> = emptyMap(),
    val calculationMode: String? = null,
)
@Serializable data class LeaveBalances(
    val year: Int, val personId: String, val items: List<LeaveBalance> = emptyList(), val canManage: Boolean = false,
    val fundingAccounts: List<com.workpasshub.android.data.entitlement.EntitlementAccount> = emptyList(),
)
fun LeaveBalances.validateFormat(rosterV2: Boolean, expectedPerson: String?, expectedYear: Int) {
    require(year == expectedYear && expectedPerson != null && personId == expectedPerson) { "invalid_response" }
    items.forEach { row ->
        require(row.personId == personId && row.year == year) { "invalid_response" }
        require(row.quotaMode == null || (row.quotaMode == "unlimited" && row.availableMinutes == 0)) { "leave_format_unsupported" }
        require(row.calculationMode == null || row.calculationMode == "fixed" || (row.calculationMode == "roster" && rosterV2)) { "leave_format_unsupported" }
    }
    fundingAccounts.forEach { it.validate(person = personId, rosterV2 = rosterV2) }
}
/** Deliberately has no reason, reviewer notes, account or balance fields. */
@Serializable data class LeaveCalendarItem(
    /** leaveType and policyName are omitted (masked) for viewers who may only see "on leave". */
    val id: String, val personId: String, val personName: String, val leaveType: String? = null,
    val policyName: String? = null, val masked: Boolean = false, val startOn: String, val endOn: String, val status: String,
    val calculationMode: String? = null,
    val unit: String? = null, val durationMinutes: Int? = null, val segments: List<LeaveSegment> = emptyList(),
    val policyNameTranslations: Map<String, String> = emptyMap(),
    val teamVisibleDates: List<String>? = null,
) {
    fun covers(date: String): Boolean = if (teamVisibleDates != null) date in teamVisibleDates
        else if (segments.isNotEmpty()) segments.any { it.date == date }
        else date >= startOn && date <= endOn
}
@Serializable data class LeaveCalendarTeam(val id: String, val name: String, val nameTranslations: Map<String, String> = emptyMap())
@Serializable data class LeaveCalendar(
    val month: String, val timezone: String, val items: List<LeaveCalendarItem> = emptyList(),
    val teams: List<LeaveCalendarTeam>? = null,
) {
    fun validateFixedOnly() { require(items.all { (it.calculationMode == null || it.calculationMode == "fixed") && it.segments.all { segment -> segment.businessDate == null } }) { "leave_format_unsupported" } }
    fun validateRosterV2() { items.forEach { row ->
        if (row.calculationMode == "roster") {
            val preview=LeavePreview(managed=true,canSubmit=false,calculationMode="roster",policyId="calendar",durationMinutes=row.durationMinutes ?: throw IllegalArgumentException("invalid_response"),segments=row.segments)
            require(rosterDisplaySegments(preview,LeaveFormatCapabilities(fixedAvailable=true,rosterRead=true),"roster","calendar") != null) { "invalid_response" }
        } else require((row.calculationMode == null || row.calculationMode == "fixed") && row.segments.all { it.businessDate == null }) { "leave_format_unsupported" }
    } }
}

/** Advisory capability, bound to the subject returned by the authenticated server. */
data class LeaveFormatCapabilities(val fixedAvailable: Boolean, val rosterRead: Boolean = false, val rosterSubmit: Boolean = false, val legacyFallback: Boolean = false, val rosterReview: Boolean = false, val companyId: String? = null, val userId: String? = null, val rosterPolicyIds: List<String> = emptyList(), val rosterRevocationReview: Boolean = false) {
    fun matches(company: String, user: String) = rosterRead && companyId == company && userId == user
}
