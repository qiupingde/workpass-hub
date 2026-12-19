package com.workpasshub.android

import com.workpasshub.android.ui.payroll.*
import com.workpasshub.android.data.payroll.PayrollLine
import com.workpasshub.android.data.payroll.payrollJson
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.*
import org.junit.Test

class PayrollTextTest {
    @Test fun leavePolicyNameFallsBackWhenMissing() {
        assertEquals("Annual leave", payrollLeavePolicyName(" Annual leave ", "annual"))
        assertEquals("annual", payrollLeavePolicyName("  ", "annual"))
    }
    @Test fun manualLabelTranslationsSurviveSerializationAndFallbackOnOldServers() {
        val manual = PayrollFixtures.line.copy(kind = "calculated", category = "bonus", label = "Performance bonus", labelTranslations = mapOf("zh" to "绩效奖金", "bn" to "কর্মদক্ষতা বোনাস"))
        val json = payrollJson.encodeToString(manual)
        val decoded = payrollJson.decodeFromString<PayrollLine>(json)
        decoded.validate(employee = true)
        assertNull(systemPayrollLineKey(decoded))
        assertEquals("绩效奖金", customPayrollLineTitle(decoded, "zh-SG"))
        assertEquals("কর্মদক্ষতা বোনাস", customPayrollLineTitle(decoded, "bn"))
        assertEquals("Performance bonus", customPayrollLineTitle(decoded, "ta"))
        val old = JsonObject(payrollJson.parseToJsonElement(json).jsonObject - "labelTranslations")
        assertEquals("Performance bonus", customPayrollLineTitle(payrollJson.decodeFromJsonElement<PayrollLine>(old), "zh"))
        assertEquals("Performance bonus", customPayrollLineTitle(decoded.copy(kind = "legacy_manual"), "zh"))
        assertThrows(IllegalArgumentException::class.java) { decoded.copy(labelTranslations = mapOf("xx" to "invalid")).validate(employee = true) }
    }
    @Test fun expenseSystemMarkerSurvivesDecodeWithoutTranslatingCustomOrOldLabels() {
        val row = PayrollFixtures.line.copy(kind = "calculated", category = "reimbursement", label = "Approved reimbursement", employeeExplanation = "Approved reimbursement", systemLabel = "expense_claim")
        val encoded = payrollJson.encodeToString(row)
        val decoded = payrollJson.decodeFromString<PayrollLine>(encoded)
        assertEquals("expense_claim", systemPayrollLineKey(decoded))
        assertEquals("已批准的报销", payrollLineExplanation(decoded, "已批准的报销"))
        assertNull(systemPayrollLineKey(decoded.copy(systemLabel = null)))
        assertNull(systemPayrollLineKey(decoded.copy(systemLabel = "future_marker")))
        assertNull(systemPayrollLineKey(decoded.copy(category = "allowance")))
        assertNull(systemPayrollLineKey(decoded.copy(kind = "legacy_manual")))
        assertEquals("Personal note", payrollLineExplanation(decoded.copy(employeeExplanation = "Personal note"), "已批准的报销"))
        val oldJson = JsonObject(payrollJson.parseToJsonElement(encoded).jsonObject - "systemLabel")
        assertNull(payrollJson.decodeFromJsonElement<PayrollLine>(oldJson).systemLabel)
    }
    @Test fun onlyCalculatedSystemCategoriesTranslate() {
        for (category in listOf("monthly_salary", "normal_time", "unpaid_leave", "absence", "normal_adjustment")) {
            val row = PayrollFixtures.line.copy(kind = "calculated", category = category, label = "Saved system text")
            assertEquals(category, systemPayrollLineKey(row))
            assertNull(systemPayrollLineKey(row.copy(kind = "legacy_manual")))
            assertNull(systemPayrollLineKey(row.copy(kind = "manual")))
        }
        for (category in listOf("manual", "allowance", "legacy_manual", "future_category")) {
            assertNull(systemPayrollLineKey(PayrollFixtures.line.copy(category = category, label = "Monthly salary")))
        }
    }
    @Test fun premiumBucketsAreWhitelistedWithoutTranslatingCustomLabels() {
        for (label in listOf("canonical_overtime", "early_ot", "late_ot", "rest_day", "public_holiday")) {
            assertEquals(label, systemPayrollLineKey(PayrollFixtures.line.copy(category = "premium_time", label = label)))
            assertNull(systemPayrollLineKey(PayrollFixtures.line.copy(category = "allowance", label = label)))
        }
        assertNull(systemPayrollLineKey(PayrollFixtures.line.copy(category = "premium_time", label = "Employee custom premium")))
    }
    @Test fun explanationFollowsTitleOnlyWhenItExactlyEqualsASystemLabel() {
        val row = PayrollFixtures.line.copy(category = "monthly_salary", label = "Monthly salary", employeeExplanation = "Monthly salary")
        assertEquals("固定月薪", payrollLineExplanation(row, "固定月薪"))
        for (text in listOf("Monthly salary ", "My Monthly salary", "Monthly salary\n")) {
            assertEquals(text, payrollLineExplanation(row.copy(employeeExplanation = text), "固定月薪"))
        }
        assertEquals("Monthly salary", payrollLineExplanation(row.copy(category = "manual"), "固定月薪"))
        assertEquals("Monthly salary", payrollLineExplanation(row.copy(kind = "legacy_manual"), "固定月薪"))
    }
    @Test fun sourceTranslationRequiresExactKindLabelAndSystemAbsenceKey() {
        val source = PayrollFixtures.source.reference
        assertEquals("unpaid_leave", systemPayrollSourceKey(source.copy(kind = "leave", label = "unpaid_leave")))
        assertNull(systemPayrollSourceKey(source.copy(kind = "manual_coverage", label = "unpaid_leave")))
        for (key in listOf("absence:2026-10-01", "absence:2026-10-01:2026-10-01:540:600")) {
            assertEquals("absence", systemPayrollSourceKey(source.copy(kind = "manual_coverage", label = "absence", key = key)))
        }
        for (key in listOf("manual:absence", "manual:absence:2026-10-01", "absence:2026-10-01:note", "prefix:absence:2026-10-01", "absence:2026-10-01\n")) {
            assertNull(systemPayrollSourceKey(source.copy(kind = "manual_coverage", label = "absence", key = key)))
        }
        assertNull(systemPayrollSourceKey(source.copy(kind = "leave", label = "absence", key = "absence:2026-10-01")))
        assertEquals("expense_claim", systemPayrollSourceKey(source.copy(kind = "expense_claim", label = "Approved reimbursement", key = "expense-claim:synthetic-123")))
        assertNull(systemPayrollSourceKey(source.copy(kind = "expense_claim", label = "Custom expense", key = "expense-claim:synthetic-123")))
        assertNull(systemPayrollSourceKey(source.copy(kind = "expense_claim", label = "Approved reimbursement", key = "manual:synthetic-123")))
    }
}
