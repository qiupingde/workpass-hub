package com.workpasshub.android

import com.workpasshub.android.data.*
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import okhttp3.CookieJar
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.*
import org.junit.Test

class InboxLeaveFormatTest {
 @Test fun olderResponsesDoNotInventTruncationAndNewFlagsRemainSeparate() {
  val old=Json.decodeFromString<InboxPage>("""{"items":[],"total":0}""");assertFalse(old.reassignmentReviewerTruncated);assertFalse(old.reassignmentOwnerTruncated)
  val updated=Json.decodeFromString<InboxPage>("""{"items":[],"reassignmentReviewerTruncated":true,"reassignmentOwnerTruncated":false}""");assertTrue(updated.reassignmentReviewerTruncated);assertFalse(updated.reassignmentOwnerTruncated)
 }
 private fun item(mode:JsonElement? = null, kind:String="leave", type:String="leave") = InboxItem(id="n",kind=kind,sourceType=type,createdAt=1,data=if(mode==null) JsonObject(emptyMap()) else buildJsonObject { put("calculationMode",mode) })
 @Test fun oldFixedAndNegotiatedRosterAreDistinctAndUnknownFailsClosed() {
  InboxPage(items=listOf(item())).validateLeaveFormat(false)
  InboxPage(items=listOf(item(JsonPrimitive("fixed")))).validateLeaveFormat(false)
  val roster=InboxPage(items=listOf(item(JsonPrimitive("roster"))))
  assertTrue(runCatching { roster.validateLeaveFormat(false) }.isFailure); roster.validateLeaveFormat(true)
  listOf(item(JsonPrimitive("future")),item(JsonNull),item(JsonPrimitive(true)),item(JsonPrimitive("roster"),"time","timesheet")).forEach { row -> assertTrue(runCatching { InboxPage(items=listOf(row)).validateLeaveFormat(true) }.isFailure) }
 }
 @Test fun negotiatedHeaderTravelsOnListPaginationFilterAndMarkRead() = runBlocking {
  MockWebServer().use { server ->
   val api=WorkPassApi(server.url("/").newBuilder().host("127.0.0.1").build().toString(),CookieJar.NO_COOKIES)
   val inbox="""{"code":0,"data":{"items":[{"id":"n","kind":"leave","sourceType":"leave","sourceId":"r","createdAt":1,"data":{"calculationMode":"roster"}}],"total":1,"unread":1,"page":2,"pageSize":20}}"""
   server.enqueue(MockResponse().setBody(inbox));api.inbox("company","unread",2,rosterV2=true);val list=server.takeRequest();assertEquals("2",list.requestUrl!!.queryParameter("page"));assertEquals("unread",list.requestUrl!!.queryParameter("filter"));assertEquals("roster-v2",list.getHeader("X-WorkPass-Leave-Format"))
   server.enqueue(MockResponse().setBody("""{"code":0,"data":{}}"""));api.markRead("company","n",rosterV2=true);assertEquals("roster-v2",server.takeRequest().getHeader("X-WorkPass-Leave-Format"))
   server.enqueue(MockResponse().setBody(inbox));assertTrue(runCatching { api.inbox("company") }.isFailure);assertNull(server.takeRequest().getHeader("X-WorkPass-Leave-Format"))
  }
 }
}
