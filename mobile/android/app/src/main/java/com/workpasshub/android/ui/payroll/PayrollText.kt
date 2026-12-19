package com.workpasshub.android.ui.payroll

import com.workpasshub.android.data.payroll.PayrollLine
import com.workpasshub.android.data.payroll.PayrollSourceReference
import com.workpasshub.android.i18n.configuredText
import com.workpasshub.android.i18n.AppLanguageRuntime

/** Translate only the server-defined calculated categories; custom and legacy labels stay literal. */
internal fun systemPayrollLineKey(row: PayrollLine): String? {
    if (row.kind != "calculated") return null
    if (row.category == "reimbursement" && row.systemLabel == "expense_claim") return "expense_claim"
    if (row.category in setOf("monthly_salary", "normal_time", "unpaid_leave", "absence", "normal_adjustment")) return row.category
    if (row.category == "premium_time" && row.label in setOf("canonical_overtime", "early_ot", "late_ot", "rest_day", "public_holiday")) return row.label
    return null
}

internal fun payrollLineExplanation(row: PayrollLine, translatedTitle: String): String =
    if (systemPayrollLineKey(row) != null && row.employeeExplanation == row.label) translatedTitle else row.employeeExplanation

internal fun customPayrollLineTitle(row: PayrollLine, languageTag: String = AppLanguageRuntime.currentTag()): String =
    if (row.kind == "calculated") configuredText(row.label, row.labelTranslations, languageTag) else row.label

private val systemAbsenceKey = Regex("absence:(20|21)\\d{2}-\\d{2}-\\d{2}(?::(20|21)\\d{2}-\\d{2}-\\d{2}:\\d{1,4}:\\d{1,4})?")

internal fun systemPayrollSourceKey(source: PayrollSourceReference): String? = when {
    source.kind == "expense_claim" && source.label == "Approved reimbursement" && Regex("expense-claim:[a-zA-Z0-9_.:-]{1,120}").matches(source.key) -> "expense_claim"
    source.kind == "leave" && source.label == "unpaid_leave" -> "unpaid_leave"
    source.kind == "manual_coverage" && source.label == "absence" && systemAbsenceKey.matches(source.key) -> "absence"
    else -> null
}

/** Historical snapshots may have no policy name; preserve their existing policy key. */
internal fun payrollLeavePolicyName(name: String, key: String, translations: Map<String, String> = emptyMap(), languageTag: String = AppLanguageRuntime.currentTag()): String =
    configuredText(name.trim().ifEmpty { key }, translations, languageTag)
