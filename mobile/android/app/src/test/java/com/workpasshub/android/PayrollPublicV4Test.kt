package com.workpasshub.android
import com.workpasshub.android.data.payroll.*
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test
import com.workpasshub.android.data.ApiException
import com.workpasshub.android.data.WorkPassApi
import kotlinx.coroutines.runBlocking
import okhttp3.CookieJar
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer

class PayrollPublicV4Test {
 private fun row(snapshot: PublishedFinancialSnapshot? = null): JsonObject {
  val payment=PayrollFixtures.detail.currentPayment.copy(paidCents=null,bankReservedCents=null,outstandingCents=null,availableToPayCents=null,status="unavailable",canOpenPaymentRecords=false)
  val m=PayrollFixtures.v2(payrollJson.encodeToJsonElement(PayrollFixtures.detail.copy(currentPayment=payment,paymentCount=snapshot?.payments?.size))).jsonObject.toMutableMap()
  m["settlementRepresentation"]=JsonPrimitive("published_financial_v4");m["publicVersionBasis"]=JsonPrimitive("payroll_publication_revision");m["paymentCountAsOf"]=snapshot?.let { JsonPrimitive(it.asOf) } ?: JsonNull
  m["version"]=JsonPrimitive(2)
  m["publishedFinancialSnapshot"]=snapshot?.let { payrollJson.encodeToJsonElement(it) } ?: JsonNull
  return JsonObject(m)
 }
 @Test fun oldOrEmptyUnmarkedPagesDemandUpgrade() {
  assertTrue(runCatching { requirePublicPayroll(buildJsonObject { put("items",buildJsonArray {}) }) }.isFailure)
  requirePublicPayroll(row())
 }
 @Test fun unavailableCountsAreNotTreatedAsZero() {
  val d=payrollWindowsDetail(row());d.validate("pay","person","mine");assertNull(d.paymentCount);assertNull(d.paymentCountAsOf)
  val changed=JsonObject(row()+mapOf("paymentCount" to JsonPrimitive(0)));assertTrue(runCatching { payrollWindowsDetail(changed).validate("pay","person","mine") }.isFailure)
 }
 @Test fun countAndTimestampMustMatchDisclosedSnapshot() {
  val snap=PublishedFinancialSnapshot("published_financial_v1","pub","pay","person",1790000000000,9400,5000,4400,0,0,listOf(PublishedFinancialPayment("payroll_payment","posted","2026-10-01",5000)))
  payrollWindowsDetail(row(snap)).validate("pay","person","mine")
  val wrong=JsonObject(row(snap)+mapOf("paymentCountAsOf" to JsonPrimitive(1790000000001)));assertTrue(runCatching { payrollWindowsDetail(wrong).validate("pay","person","mine") }.isFailure)
 }
 @Test fun historicalAllocationRequiresRealApprovalTimeAndNonnegativeAmount() {
  HistoricalPayrollAllocation("id","advance",100,1790000000000).validate()
  assertTrue(runCatching { HistoricalPayrollAllocation("id","advance",-1,1790000000000).validate() }.isFailure)
  assertTrue(runCatching { HistoricalPayrollAllocation("id","advance",100,0).validate() }.isFailure)
 }
 @Test fun oldUnmarkedEmptyEmployeePageAnd400RequireUpgradeWhileManagementUsesV3() = runBlocking {
  val server=MockWebServer();server.start()
  val api=WorkPassApi("http://127.0.0.1:${server.port}/",CookieJar.NO_COOKIES)
  try {
   server.enqueue(MockResponse().setBody("""{"code":0,"data":{"items":[],"total":0,"page":1,"pageSize":20}}"""))
   val old=runCatching { api.payrollWindowsSummaries("company","mine","","",1) }.exceptionOrNull()
   assertEquals("payroll_upgrade_required",old?.message)
   assertEquals("published_financial_v4",server.takeRequest().requestUrl!!.queryParameter("settlementRepresentation"))
   server.enqueue(MockResponse().setResponseCode(400).setBody("""{"code":-1,"message":"unsupported"}"""))
   assertEquals("payroll_upgrade_required",runCatching { api.payrollWindowsSummaries("company","mine","","",1) }.exceptionOrNull()?.message)
   server.takeRequest()
   server.enqueue(MockResponse().setBody("""{"code":0,"data":{"items":[],"total":0,"page":1,"pageSize":20}}"""))
   assertEquals(0,api.payrollWindowsSummaries("company","management","","",1).total)
   assertEquals("adjustments_v3",server.takeRequest().requestUrl!!.queryParameter("settlementRepresentation"))
  } finally { api.cancelRequests();server.close() }
 }
 @Test fun historicalAllocationsRequireApprovalSnapshotBasisAndV4() = runBlocking {
  val server=MockWebServer();server.start();val api=WorkPassApi("http://127.0.0.1:${server.port}/",CookieJar.NO_COOKIES)
  try {
   server.enqueue(MockResponse().setBody("""{"code":0,"data":{"items":[],"total":0,"page":1,"pageSize":20,"basis":"live"}}"""))
   assertTrue(runCatching { api.payrollHistoricalAllocations("company","pay",1,"calc") }.isFailure)
   val request=server.takeRequest(); assertEquals("historicalAllocations",request.requestUrl!!.queryParameter("view")); assertEquals("published_financial_v4",request.requestUrl!!.queryParameter("settlementRepresentation"))
   server.enqueue(MockResponse().setBody("""{"code":0,"data":{"items":[{"id":"a","advanceId":"b","amountCents":500,"adoptedAt":1790000000000}],"total":1,"page":1,"pageSize":20,"basis":"payroll_approval_snapshot","settlementRepresentation":"published_financial_v4"}}"""))
   assertEquals(500L,api.payrollHistoricalAllocations("company","pay",1,"calc").items.single().amountCents)
  } finally { api.cancelRequests();server.close() }
 }
}
