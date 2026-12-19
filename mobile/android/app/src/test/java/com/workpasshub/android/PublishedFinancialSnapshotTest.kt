package com.workpasshub.android
import com.workpasshub.android.data.payroll.*
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test
class PublishedFinancialSnapshotTest {
 private fun row(snapshot: JsonElement? = null): JsonObject {
  val payment = PayrollFixtures.detail.currentPayment.copy(paidCents = null, bankReservedCents = null, outstandingCents = null, availableToPayCents = null, status = "unavailable", canOpenPaymentRecords = false)
  val map = PayrollFixtures.v2(payrollJson.encodeToJsonElement(PayrollFixtures.detail.copy(currentPayment = payment))).jsonObject.toMutableMap()
  map["settlementRepresentation"] = JsonPrimitive("adjustments_v3"); if(snapshot != null) map["publishedFinancialSnapshot"] = snapshot; return JsonObject(map)
 }
 private fun snapshot() = PublishedFinancialSnapshot("published_financial_v1", "pub", "pay", "person", 1790000000000, 9400, 5000, 4400, 0, 1000, listOf(PublishedFinancialPayment("payroll_payment", "posted", "2026-10-01", 5000), PublishedFinancialPayment("payroll_reversal", "reversed", "2026-10-02", 1000)))
 @Test fun missingOrNullSnapshotKeepsLegacyDetailUnavailable() { for (value in listOf(row(), row(JsonNull))) { val d=payrollWindowsDetail(value); d.validate("pay", "person", "mine"); assertNull(d.publishedFinancialSnapshot) } }
 @Test fun snapshotAndRedactedPaymentsArePreserved() { val value=snapshot(); val d=payrollWindowsDetail(row(payrollJson.encodeToJsonElement(value))); d.validate("pay", "person", "mine"); assertEquals(value,d.publishedFinancialSnapshot) }
 @Test fun mismatchedIdentityOrMalformedPaymentsFailClosed() { for (value in listOf(snapshot().copy(personId="other"), snapshot().copy(payrollId="other"), snapshot().copy(publicationId="other"), snapshot().copy(asOf=0), snapshot().copy(payments=listOf(PublishedFinancialPayment("payroll_payment", "posted", "bad", 1))), snapshot().copy(payableCents=-1))) assertTrue(runCatching { payrollWindowsDetail(row(payrollJson.encodeToJsonElement(value))).validate("pay", "person", "mine") }.isFailure) }
 @Test fun publishedLeaveCorrectionsRetainSignedAmountsAndOldSnapshotsNeedNoSources() {
  val old=JsonObject(payrollJson.encodeToJsonElement(snapshot()).jsonObject - "sources")
  val decoded=payrollWindowsDetail(row(old));decoded.validate("pay","person","mine");assertTrue(decoded.publishedFinancialSnapshot!!.sources.isEmpty())
  val source=PublishedLeaveFinancialSource("pub-leave","post","correction",-2500,1789999999000)
  val value=snapshot().copy(sources=listOf(source)); val detail=payrollWindowsDetail(row(payrollJson.encodeToJsonElement(value)));detail.validate("pay","person","mine");assertEquals(source,detail.publishedFinancialSnapshot!!.sources.single())
 }
 @Test fun malformedUndisclosedSourceIsRejected() {
  val source=PublishedLeaveFinancialSource("pub-leave","post","correction",2500,1789999999000)
  for (values in listOf(listOf(source.copy(publicationId="")),listOf(source.copy(approvedAt=1790000000001)),listOf(source.copy(signedDeltaCents=Long.MIN_VALUE)),listOf(source,source),List(21){source.copy(postingId="p$it",publicationId="u$it")})) {
   val d=payrollWindowsDetail(row(payrollJson.encodeToJsonElement(snapshot().copy(sources=values)))); assertTrue(runCatching { d.validate("pay","person","mine") }.isFailure)
  }
 }
}
