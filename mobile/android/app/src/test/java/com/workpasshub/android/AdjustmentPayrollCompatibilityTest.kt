package com.workpasshub.android

import com.workpasshub.android.data.payroll.*
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test

class AdjustmentPayrollCompatibilityTest {
    private fun unavailablePayment() = PayrollFixtures.detail.currentPayment.copy(paidCents = null, bankReservedCents = null, outstandingCents = null, availableToPayCents = null, status = "unavailable", canOpenPaymentRecords = false)
    private fun wire(marker: Boolean, settlement: AdjustmentSettlement? = AdjustmentFixtures.unavailable): JsonObject {
        val row = PayrollFixtures.v2(payrollJson.encodeToJsonElement(PayrollFixtures.detail.copy(currentPayment = unavailablePayment()))).jsonObject.toMutableMap()
        if(marker) row["settlementRepresentation"] = JsonPrimitive("adjustments_v3")
        if(settlement != null) row["adjustmentSettlement"] = payrollJson.encodeToJsonElement(settlement)
        return JsonObject(row)
    }
    @Test fun oldV1ValidatorCannotAcceptNullablePaymentOrInjectedTransientPermission() {
        val v1 = payrollJson.encodeToJsonElement(PayrollFixtures.detail.copy(currentPayment = unavailablePayment())).jsonObject
        val injection = JsonObject(v1 + mapOf("settlementRepresentation" to JsonPrimitive("adjustments_v3")))
        val decoded = payrollJson.decodeFromJsonElement<PayrollDetail>(injection)
        assertNull(decoded.settlementRepresentation); assertTrue(runCatching { decoded.validate("pay", "person", "mine") }.isFailure)
    }
    @Test fun explicitWireMarkerPermitsUnavailableAndRetainsFrozenPayroll() {
        val d = payrollWindowsDetail(wire(true)); d.validate("pay", "person", "mine")
        assertEquals(9400L, d.totals.netCents); assertNull(d.currentPayment.outstandingCents); assertEquals("unavailable", d.currentPayment.status)
        assertEquals(AdjustmentFixtures.unavailable, d.adjustmentSettlement); assertEquals("adjustments_v3", d.settlementRepresentation)
    }
    @Test fun noMarkerCannotSilentlyConvertOldPayrollToNullFinancials() {
        assertTrue(runCatching { payrollWindowsDetail(wire(false)) }.isFailure)
        val noExtra = payrollWindowsDetail(wire(false, null)); assertTrue(runCatching { noExtra.validate("pay", "person", "mine") }.isFailure)
    }
    @Test fun unavailableWithZeroFallbackOrMixedSettlementNumbersIsRejected() {
        val row = wire(true).toMutableMap(); row["currentPayment"] = payrollJson.encodeToJsonElement(unavailablePayment().copy(paidCents = 0))
        assertTrue(runCatching { payrollWindowsDetail(JsonObject(row)).validate("pay", "person", "mine") }.isFailure)
        assertTrue(runCatching { payrollWindowsDetail(wire(true, AdjustmentFixtures.unavailable.copy(payableCents = 0))).validate("pay", "person", "mine") }.isFailure)
    }
    @Test fun readRequestsExplicitlyOptInWithoutChangingOriginalAckBody() = runBlocking {
        PayrollHarness(this).use { h -> h.opened(); assertTrue(h.requests.all { it.requestUrl!!.queryParameter("settlementRepresentation") == if (it.requestUrl!!.queryParameter("scope") == "mine") "published_financial_v4" else "adjustments_v3" })
            val original = PendingPayrollAcknowledgement(h.controller.state.value!!.identity, "pay", "pub", 3, "original-ack-key", 100)
            assertEquals(buildJsonObject { put("publicationId", "pub"); put("publicationVersion", 3); put("acknowledgedRead", true); put("idempotencyKey", "original-ack-key") }, original.payload())
        }
    }
    @Test fun adjustmentPayableNeedsExplicitMarkerAndIsNeverEmployeePayroll() {
        val row = PayrollFixtures.v2(payrollJson.encodeToJsonElement(PayrollFixtures.summary(mode = "legacy_manual"))).jsonObject.toMutableMap()
        val period = PayrollWindowPeriod("adjustment_payable", null, "2026-11-02", "2026-11-10", "2026-12", "2026-12-05", listOf("2026-11"), "Asia/Singapore", null)
        row["period"] = payrollJson.encodeToJsonElement(period)
        assertTrue(runCatching { payrollWindowsSummary(JsonObject(row)) }.isFailure)
        row["settlementRepresentation"] = JsonPrimitive("adjustments_v3")
        val decoded = payrollWindowsSummary(JsonObject(row)); decoded.validate("person", "management")
        assertEquals("2026-11-02", decoded.windowPeriod!!.startOn); assertTrue(runCatching { decoded.validate("person", "mine") }.isFailure)
    }
}
