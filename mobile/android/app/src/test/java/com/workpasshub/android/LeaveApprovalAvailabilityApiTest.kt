package com.workpasshub.android

import com.workpasshub.android.data.WorkPassApi
import kotlinx.coroutines.runBlocking
import okhttp3.CookieJar
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.*
import org.junit.Test
import java.net.InetAddress

class LeaveApprovalAvailabilityApiTest {
    @Test fun validatesResponseAndBindsRequestVersion() = runBlocking {
        MockWebServer().use { server ->
            server.start(InetAddress.getByName("127.0.0.1"), 0)
            val api = WorkPassApi("http://127.0.0.1:${server.port}/", CookieJar.NO_COOKIES)
            fun response(data: String) = MockResponse().setResponseCode(200).setBody("""{"code":0,"data":$data}""")
            server.enqueue(response("""{"status":"needs_attention"}"""))
            assertEquals("needs_attention", api.leaveApprovalAvailability("company", "request", 3))
            val request = server.takeRequest().requestUrl!!
            assertEquals("company", request.queryParameter("companyId"))
            assertEquals("approval-availability", request.queryParameter("view"))
            assertEquals("request", request.queryParameter("requestId"))
            assertEquals("3", request.queryParameter("version"))
            server.enqueue(response("""{"status":"approved"}"""))
            assertTrue(runCatching { api.leaveApprovalAvailability("company", "request", 3) }.isFailure)
            server.enqueue(response("""{"status":"not_detected","extra":true}"""))
            assertTrue(runCatching { api.leaveApprovalAvailability("company", "request", 3) }.isFailure)
        }
    }
}
