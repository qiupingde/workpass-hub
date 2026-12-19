package com.workpasshub.android

import com.workpasshub.android.data.ApiException
import com.workpasshub.android.data.WorkPassApi
import com.workpasshub.android.ui.claimMinorUnits
import com.workpasshub.android.ui.claimInputError
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import okhttp3.CookieJar
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.*
import org.junit.Test

class ClaimContractTest {
 @Test fun minorUnitsRespectPrecisionWithoutRounding() {
  assertEquals(1250L, claimMinorUnits("12.50", "SGD")); assertEquals(1250L, claimMinorUnits("12,5", "SGD"))
  assertEquals(12L, claimMinorUnits("12", "JPY")); assertEquals(12345L, claimMinorUnits("12.345", "KWD"))
  assertNull(claimMinorUnits("1.001", "SGD")); assertNull(claimMinorUnits("12.5", "JPY")); assertNull(claimMinorUnits("0", "SGD")); assertNull(claimMinorUnits("1,000.00", "SGD"))
 }
 @Test fun missingCategoryIsNotReportedAsInvalidAmount() {
  assertEquals("CATEGORY_REQUIRED", claimInputError(false,"12.00",null,true,"Merchant","Purpose",true))
  assertEquals("INVALID_AMOUNT", claimInputError(true,"12.001",null,true,"Merchant","Purpose",true))
  assertNull(claimInputError(true,"12.00",1200L,true,"Merchant","Purpose",true))
 }
 @Test fun routesBindCompanyRequestLanguageAndOperationKey() = runBlocking {
  MockWebServer().use { server ->
   val api=WorkPassApi(server.url("/").newBuilder().host("127.0.0.1").build().toString(),CookieJar.NO_COOKIES) { "zh" }
   server.enqueue(MockResponse().setBody("""{"code":0,"data":{"personId":"p"}}"""))
   assertEquals("p",api.claims("company-a","configuration").jsonObject["personId"]!!.jsonPrimitive.content)
   val get=server.takeRequest(); assertEquals("/api/hr/claims",get.requestUrl!!.encodedPath); assertEquals("company-a",get.requestUrl!!.queryParameter("companyId")); assertEquals("zh",get.getHeader("X-Hr-Locale"))
   server.enqueue(MockResponse().setBody("""{"code":0,"data":{"hasPossibleDuplicate":true}}"""))
   assertTrue(api.claims("company-a","duplicates",mapOf("id" to "claim-a")).jsonObject["hasPossibleDuplicate"]!!.jsonPrimitive.boolean)
   val dup=server.takeRequest(); assertEquals("duplicates",dup.requestUrl!!.queryParameter("view")); assertEquals("claim-a",dup.requestUrl!!.queryParameter("id"))
   server.enqueue(MockResponse().setBody("""{"code":0,"data":{"id":"claim-a","version":1}}"""))
   api.claimCommand("company-a","submit",buildJsonObject { put("id","claim-a"); put("version",1); put("operationKey","fixed-key") })
   val post=server.takeRequest(); val json=Json.parseToJsonElement(post.body.readUtf8()).jsonObject
   assertEquals("company-a",json["companyId"]!!.jsonPrimitive.content); assertEquals("fixed-key",json["input"]!!.jsonObject["operationKey"]!!.jsonPrimitive.content)
   server.enqueue(MockResponse().setBody("""{"code":0,"data":{"uploadToken":"upload-a"}}"""))
   api.uploadClaimReceipt("company-a","claim-a","retry-key","test.pdf","application/pdf","%PDF-1.7".toByteArray())
   val upload=server.takeRequest(); val body=upload.body.readUtf8(); assertEquals("/api/hr/claim-receipts",upload.requestUrl!!.encodedPath); assertTrue(body.contains("company-a") && body.contains("claim-a") && body.contains("retry-key"))
   server.enqueue(MockResponse().setResponseCode(403).setBody("""{"code":-1,"message":"PERMISSION_DENIED"}"""))
   val failure=runCatching { api.claimReceiptFile("other-company","claim-a","attachment-a") }.exceptionOrNull(); assertTrue(failure is ApiException); assertEquals(403,(failure as ApiException).status)
  }
 }
}
