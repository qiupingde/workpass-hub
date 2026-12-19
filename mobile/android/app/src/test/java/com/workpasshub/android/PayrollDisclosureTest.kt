package com.workpasshub.android

import com.workpasshub.android.data.payroll.PayrollSessionIdentity
import com.workpasshub.android.ui.payroll.*
import org.junit.Assert.*
import org.junit.Test

class PayrollDisclosureTest {
    private val identity = PayrollSessionIdentity("https://synthetic.invalid/", "user", "company", "member", "person", "employee", listOf("self.read"))
    private fun state() = PayrollSettlementState(identity, "2026-11", payrollId = "pay", detail = PayrollFixtures.detail)

    @Test fun allIdentityAndReadScopeChangesInvalidateDisclosureMemory() {
        val s = state(); val original = payrollDisclosureKey(s)
        assertNotNull(original)
        val others = listOf(identity.copy(server = "https://other.invalid/"), identity.copy(userId = "other"), identity.copy(companyId = "other"), identity.copy(membershipId = "other"), identity.copy(personId = "other"), identity.copy(role = "finance"), identity.copy(permissions = emptyList()), identity.copy(canReadPayroll = true))
        others.forEach { assertNotEquals(original, payrollDisclosureKey(s.copy(identity = it))) }
        assertNotEquals(original, payrollDisclosureKey(s.copy(scope = "management")))
    }
    @Test fun contentChangesResetDisclosureButPaymentObservationsDoNot() {
        val s = state(); val d = s.detail!!; val original = payrollDisclosureKey(s)
        val changes = listOf(d.copy(calculationId = "new"), d.copy(calculationRevision = 3), d.copy(publication = d.publication!!.copy(id = "new")), d.copy(publication = d.publication!!.copy(contentVersion = 4)))
        changes.forEach { assertNotEquals(original, payrollDisclosureKey(s.copy(detail = it))) }
        assertNotEquals(original, payrollDisclosureKey(s.copy(payrollId = "other", detail = d.copy(id = "other"))))
        assertEquals(original, payrollDisclosureKey(s.copy(detail = d.copy(currentPayment = d.currentPayment.copy(observedAt = 999, paidCents = 3000)))))
        val legacy = s.copy(detail = d.copy(mode = "legacy_manual"))
        assertNotEquals(payrollDisclosureKey(legacy), payrollDisclosureKey(legacy.copy(detail = legacy.detail!!.copy(version = 5))))
    }
    @Test fun missingLoadingDeniedOrMismatchedDetailCannotKeepExpandedSensitiveContent() {
        val s = state()
        assertNull(payrollDisclosureKey(s.copy(detail = null)))
        assertNull(payrollDisclosureKey(s.copy(loading = true)))
        assertNull(payrollDisclosureKey(s.copy(error = "payroll_unavailable")))
        assertNull(payrollDisclosureKey(s.copy(payrollId = "other")))
        assertNotNull(payrollDisclosureKey(s))
    }
}
