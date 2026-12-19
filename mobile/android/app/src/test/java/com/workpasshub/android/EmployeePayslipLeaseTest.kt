package com.workpasshub.android

import com.workpasshub.android.data.User
import com.workpasshub.android.data.payroll.*
import kotlinx.coroutines.*
import kotlinx.serialization.json.*
import okhttp3.mockwebserver.MockResponse
import org.junit.Assert.*
import org.junit.Test
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

class EmployeePayslipLeaseTest {
 private val period = PayrollWindowPeriod("regular_window", "window", "2026-10-16", "2026-10-31", "2026-11", "2026-11-05", listOf("2026-10"), "Asia/Singapore", "month_end")
 private fun wire(detail:Boolean, enabled:Boolean=true, version:Int=2):JsonObject {
  val data=(if(detail) PayrollFixtures.v4Detail(PayrollFixtures.detail.copy(publication=PayrollFixtures.detail.publication!!.copy(revision=version))) else PayrollFixtures.v4Summary(PayrollFixtures.summary())).toMutableMap();data["period"]=payrollJson.encodeToJsonElement(period)
  if(detail){data["canPrintEmployeePayslip"]=JsonPrimitive(enabled);data["version"]=JsonPrimitive(version)}
  return JsonObject(data)
 }
 private fun install(h:PayrollHarness, custom:(okhttp3.mockwebserver.RecordedRequest)->MockResponse? = {null}) {
  h.custom={ r -> custom(r) ?: when(r.requestUrl!!.queryParameter("view")) {
   "payrolls" -> PayrollFixtures.ok(PayrollFixtures.v4Page(PayrollFixtures.page(listOf(wire(false))),true))
   "payroll" -> PayrollFixtures.ok(wire(true))
   else -> null
  } }
 }
 @Test fun oldServerDoesNotExposePrintCapability() {
  val value=JsonObject(wire(true)-"canPrintEmployeePayslip");assertFalse(payrollWindowsDetail(value).canPrintEmployeePayslip)
  assertTrue(payrollWindowsDetail(wire(true)).canPrintEmployeePayslip)
  assertFalse(payrollWindowsDetail(JsonObject(wire(true)+("canPrintEmployeePayslip" to JsonPrimitive("true")))).canPrintEmployeePayslip)
 }
 @Test fun companySwitchDuringHtmlReadRejectsLateDocument() = runBlocking {
  PayrollHarness(this).use { h ->
   val entered=CountDownLatch(1);val release=CountDownLatch(1)
   install(h) { r -> if(r.requestUrl!!.encodedPath=="/api/hr/payslip") { entered.countDown();check(release.await(8,TimeUnit.SECONDS));MockResponse().setHeader("Content-Type","text/html").setBody("<!doctype html><html>Synthetic</html>") } else null }
   h.opened();val lease=h.controller.printLease()!!
   val task=async { runCatching { h.controller.prepareEmployeePrint(lease) } }
   try { withContext(Dispatchers.IO) { check(entered.await(8,TimeUnit.SECONDS)) }; h.boot=h.boot.copy(user=User("different-user")) }
   finally { release.countDown() }
   assertTrue(task.await().isFailure);assertFalse(h.controller.isPrintCurrent(lease))
  }
 }
 @Test fun publicationChangedAfterHtmlReadCannotDispatchOldDocument() = runBlocking {
  PayrollHarness(this).use { h ->
   val detailReads=AtomicInteger(0)
   install(h) { r -> when {
    r.requestUrl!!.encodedPath=="/api/hr/payslip" -> MockResponse().setHeader("Content-Type","text/html").setBody("<!doctype html><html>Synthetic</html>")
    r.requestUrl!!.queryParameter("view")=="payroll" -> PayrollFixtures.ok(wire(true,version=if(detailReads.incrementAndGet()>=3) 3 else 2))
    else -> null
   } }
   h.opened();val lease=h.controller.printLease()!!
   assertTrue(runCatching { h.controller.prepareEmployeePrint(lease) }.isFailure)
  }
 }
}
