package com.workpasshub.android

import com.workpasshub.android.data.*
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import okhttp3.CookieJar
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.*
import org.junit.Test

class LeaveBalanceFormatTest {
 private val row="""{"personId":"p","personName":"QA","policyId":"policy","policyKey":"k","policyName":"QA","policyCode":"Q","year":2026,"dailyMinutes":480,"grantedMinutes":900,"accruedMinutes":0,"adjustedMinutes":0,"reservedMinutes":0,"usedMinutes":450,"accrualDueMinutes":0,"availableMinutes":450,"version":1}"""
 private val json=Json { ignoreUnknownKeys=true }
 @Test fun validatesIdentityYearAndRosterNegotiation() {
  val fixed=json.decodeFromString<LeaveBalances>("""{"year":2026,"personId":"p","items":[$row]}""")
  fixed.validateFormat(false,"p",2026)
  fixed.copy(items=listOf(fixed.items.single().copy(quotaMode="unlimited",availableMinutes=0))).validateFormat(false,"p",2026)
  assertTrue(runCatching{fixed.copy(items=listOf(fixed.items.single().copy(quotaMode="future",availableMinutes=0))).validateFormat(false,"p",2026)}.isFailure)
  assertTrue(runCatching{fixed.copy(items=listOf(fixed.items.single().copy(quotaMode="unlimited",availableMinutes=1))).validateFormat(false,"p",2026)}.isFailure)
  val roster=json.decodeFromString<LeaveBalances>("""{"year":2026,"personId":"p","items":[${row.dropLast(1)},"calculationMode":"roster"}]}""")
  roster.validateFormat(true,"p",2026)
  assertTrue(runCatching{roster.validateFormat(false,"p",2026)}.isFailure)
  assertTrue(runCatching{roster.validateFormat(true,"other",2026)}.isFailure)
  assertTrue(runCatching{roster.validateFormat(true,"p",2027)}.isFailure)
  assertTrue(runCatching{fixed.copy(items=listOf(fixed.items.single().copy(calculationMode="future"))).validateFormat(true,"p",2026)}.isFailure)
 }
 @Test fun balanceRequestSendsHeaderOnlyForNegotiatedFormat() = runBlocking {
  MockWebServer().use { server ->
   val api=WorkPassApi(server.url("/").newBuilder().host("127.0.0.1").build().toString(),CookieJar.NO_COOKIES)
   val response="""{"code":0,"data":{"year":2026,"personId":"p","items":[$row]}}"""
   server.enqueue(MockResponse().setBody(response));api.leaveBalances("c",2026,rosterV2=true);val roster=server.takeRequest();assertEquals("roster-v2",roster.getHeader("X-WorkPass-Leave-Format"));assertEquals("unlimited_v1",roster.requestUrl!!.queryParameter("quotaSemantics"))
   server.enqueue(MockResponse().setBody(response));api.leaveBalances("c",2026);val fixed=server.takeRequest();assertNull(fixed.getHeader("X-WorkPass-Leave-Format"));assertEquals("unlimited_v1",fixed.requestUrl!!.queryParameter("quotaSemantics"))
  }
 }
}
