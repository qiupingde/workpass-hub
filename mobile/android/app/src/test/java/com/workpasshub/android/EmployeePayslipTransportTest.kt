package com.workpasshub.android

import com.workpasshub.android.data.ApiException
import com.workpasshub.android.data.WorkPassApi
import kotlinx.coroutines.runBlocking
import okhttp3.CookieJar
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.*
import org.junit.Test

class EmployeePayslipTransportTest {
 @Test fun onlyEmployeeScopeHtmlIsAccepted() = runBlocking {
  MockWebServer().use { server ->
   val api = WorkPassApi(server.url("/").newBuilder().host("127.0.0.1").build().toString(), CookieJar.NO_COOKIES) { "zh" }
   server.enqueue(MockResponse().setHeader("Content-Type", "text/html; charset=utf-8").setBody("<!doctype html><html><body>Synthetic</body></html>"))
   assertTrue(api.employeePayslipHtml("company-a", "pay-a").contains("Synthetic"))
   val request = server.takeRequest(); assertEquals("/api/hr/payslip",request.requestUrl!!.encodedPath);assertEquals("mine",request.requestUrl!!.queryParameter("scope"));assertEquals("company-a",request.requestUrl!!.queryParameter("companyId"));assertEquals("pay-a",request.requestUrl!!.queryParameter("id"));assertEquals("zh",request.getHeader("X-Hr-Locale"))
   server.enqueue(MockResponse().setResponseCode(302).setHeader("Location",server.url("/unexpected")))
   assertEquals(302,(runCatching { api.employeePayslipHtml("company-a","pay-a") }.exceptionOrNull() as ApiException).status)
   server.enqueue(MockResponse().setResponseCode(404).setBody("old service"))
   assertEquals(404,(runCatching { api.employeePayslipHtml("company-a","pay-a") }.exceptionOrNull() as ApiException).status)
   server.enqueue(MockResponse().setHeader("Content-Type","application/json").setBody("""{"code":0}"""))
   assertTrue(runCatching { api.employeePayslipHtml("company-a","pay-a") }.isFailure)
   server.enqueue(MockResponse().setHeader("Content-Type","text/html").setBody("unexpected"))
   assertTrue(runCatching { api.employeePayslipHtml("company-a","pay-a") }.isFailure)
  }
 }
}
