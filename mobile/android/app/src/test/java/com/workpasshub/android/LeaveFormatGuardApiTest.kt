package com.workpasshub.android

import com.workpasshub.android.data.LeaveDraft
import com.workpasshub.android.data.WorkPassApi
import kotlinx.coroutines.runBlocking
import okhttp3.CookieJar
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.*
import org.junit.Test

class LeaveFormatGuardApiTest {
 @Test fun actualApiRejectsNewerFormatsBeforeDecodingAndPreservesLegacyEmptyPages() = runBlocking {
  MockWebServer().use { server ->
   val api=WorkPassApi(server.url("/").newBuilder().host("127.0.0.1").build().toString(),CookieJar.NO_COOKIES)
   server.enqueue(MockResponse().setBody("""{"code":0,"data":{"items":[],"total":0,"page":1,"pageSize":20}}"""));assertTrue(api.leaves("a","mine").items.isEmpty())
   server.enqueue(MockResponse().setBody("""{"code":0,"data":{"items":[{"calculationMode":"roster"}],"total":1}}"""));assertEquals("leave_format_unsupported",runCatching{api.leaves("a","mine")}.exceptionOrNull()?.message)
   server.enqueue(MockResponse().setBody("""{"code":0,"data":{"month":"2030-01","timezone":"UTC","items":[{"segments":[{"businessDate":"2030-01-07"}]}]}}"""));assertEquals("leave_format_unsupported",runCatching{api.leaveCalendar("a","2030-01")}.exceptionOrNull()?.message)
   server.enqueue(MockResponse().setBody("""{"code":0,"data":{"managed":true,"canSubmit":true,"durationMinutes":1,"calculationMode":"roster"}}"""));assertEquals("leave_format_unsupported",runCatching{api.previewLeave("a",LeaveDraft())}.exceptionOrNull()?.message)
  }
 }
}
