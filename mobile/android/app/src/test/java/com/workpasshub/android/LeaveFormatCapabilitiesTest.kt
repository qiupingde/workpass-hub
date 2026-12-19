package com.workpasshub.android

import com.workpasshub.android.data.ApiException
import com.workpasshub.android.data.WorkPassApi
import kotlinx.coroutines.runBlocking
import okhttp3.CookieJar
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.*
import org.junit.Test

class LeaveFormatCapabilitiesTest {
 @Test fun rosterDiscoveryIsBoundToCompanyUserAndNeedsCompleteFlags() = runBlocking {
  MockWebServer().use { server ->
   val api=WorkPassApi(server.url("/").newBuilder().host("127.0.0.1").build().toString(),CookieJar.NO_COOKIES)
   val response="""{"code":0,"data":{"companyId":"a","userId":"u","supportedFormats":["fixed-v1","roster-v2"],"selectedFormat":"roster-v2","roster":{"read":true,"submit":true,"review":false},"rosterPolicyIds":["p"]}}"""
   server.enqueue(MockResponse().setBody(response)); val result=api.leaveFormatCapabilities("a","u")
   assertTrue(result.matches("a","u")); assertFalse(result.matches("b","u")); assertFalse(result.matches("a","v")); assertTrue(result.rosterSubmit); assertFalse(result.rosterReview); assertFalse(result.rosterRevocationReview)
   server.enqueue(MockResponse().setBody(response.replace("\"review\":false", "\"review\":false,\"revocationReview\":true"))); val hr=api.leaveFormatCapabilities("a","u"); assertFalse(hr.rosterReview); assertTrue(hr.rosterRevocationReview)
   server.enqueue(MockResponse().setBody(response)); try { api.leaveFormatCapabilities("a","v");fail("wrong user") } catch (_:java.io.IOException) {}
   server.enqueue(MockResponse().setBody(response.replace("\"companyId\":\"a\"","\"companyId\":\"b\""))); try { api.leaveFormatCapabilities("a","u");fail("wrong company") } catch (_:java.io.IOException) {}
   server.enqueue(MockResponse().setBody(response.replace("\"review\":false", "\"review\":null"))); try { api.leaveFormatCapabilities("a","u");fail("missing review") } catch (_:java.io.IOException) {}
  }
 }
 @Test fun negotiatesFixedAndNeverEnablesUnsupportedRoster() = runBlocking {
  MockWebServer().use { server ->
   val api=WorkPassApi(server.url("/").newBuilder().host("127.0.0.1").build().toString(),CookieJar.NO_COOKIES)
   server.enqueue(MockResponse().setBody("""{"code":0,"data":{"supportedFormats":["fixed-v1","roster-v2"],"selectedFormat":"fixed-v1","roster":{"read":true,"submit":true}}}"""))
   val result=api.leaveFormatCapabilities("tenant-a");assertTrue(result.fixedAvailable);assertFalse(result.rosterRead);assertFalse(result.rosterSubmit);assertFalse(result.legacyFallback)
   val req=server.takeRequest();assertEquals("tenant-a",req.requestUrl!!.queryParameter("companyId"));assertEquals("capabilities",req.requestUrl!!.queryParameter("view"));assertEquals("fixed-v1,roster-v2",req.requestUrl!!.queryParameter("formats"))
   server.enqueue(MockResponse().setResponseCode(400).setBody("""{"code":-1,"message":"Unknown view"}"""));val old=api.leaveFormatCapabilities("tenant-a");assertTrue(old.fixedAvailable);assertTrue(old.legacyFallback);assertFalse(old.rosterSubmit)
   server.enqueue(MockResponse().setResponseCode(403).setBody("""{"code":-1,"message":"Forbidden"}"""));try{api.leaveFormatCapabilities("tenant-b");fail("expected denial")}catch(e:ApiException){assertEquals(403,e.status)}
   server.enqueue(MockResponse().setBody("""{"code":0,"data":{"supportedFormats":["fixed-v1"],"selectedFormat":"roster-v2"}}"""));try{api.leaveFormatCapabilities("tenant-a");fail("expected invalid response")}catch(_:java.io.IOException){}
  }
 }
}
