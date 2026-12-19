package com.workpasshub.android

import com.workpasshub.android.data.WorkPassApi
import kotlinx.coroutines.runBlocking
import okhttp3.CookieJar
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.*
import org.junit.Test
import java.util.concurrent.TimeUnit

class ReassignedLeaveApiTest {
    @Test fun ownerHistoryChecksResponseAndBindsRequestAndCompany() = runBlocking {
        MockWebServer().use { server ->
            val api = WorkPassApi(server.url("/").newBuilder().host("127.0.0.1").build().toString(), CookieJar.NO_COOKIES)
            server.enqueue(MockResponse().setBody("""{"code":0,"data":{"items":[{"step":1,"fromName":"Old","toName":"New","actorName":null,"reason":"Unavailable","createdAt":1793759691961}]}}"""))
            val result = api.reassignmentOwnerHistory("company", "request")
            assertEquals("New", result.items.single().toName)
            assertNull(result.items.single().actorName)
            val request = server.takeRequest()
            assertEquals("reassignmentOwnerHistoryCandidate", request.requestUrl?.queryParameter("view"))
            assertEquals("company", request.requestUrl?.queryParameter("companyId"))
            assertEquals("request", request.requestUrl?.queryParameter("requestId"))
            server.enqueue(MockResponse().setBody("""{"code":0,"data":{"items":[{"step":6,"fromName":"Old","toName":"New","actorName":null,"reason":"Unavailable","createdAt":1793759691961}]}}"""))
            assertEquals("invalid_response", runCatching { api.reassignmentOwnerHistory("company", "request") }.exceptionOrNull()?.message)
        }
    }
    @Test fun candidateProtocolRequiresDiscoveryAndExplicitHeaderAndRejectsMalformedData() = runBlocking {
        MockWebServer().use { server ->
            val api = WorkPassApi(server.url("/").newBuilder().host("127.0.0.1").build().toString(), CookieJar.NO_COOKIES)
            server.enqueue(MockResponse().setResponseCode(404).setBody("""{"code":-1,"message":"not available"}"""))
            assertFalse(api.reassignedLeaveAvailable("company"))
            assertEquals("reassignmentCandidate", server.takeRequest().requestUrl?.queryParameter("view"))
            server.enqueue(MockResponse().setBody("""{"code":0,"data":{"available":true}}"""))
            assertTrue(api.reassignedLeaveAvailable("company"))
            server.takeRequest()
            server.enqueue(MockResponse().setBody("""{"code":0,"data":{"available":"true"}}"""))
            assertEquals("invalid_response", runCatching { api.reassignedLeaveAvailable("company") }.exceptionOrNull()?.message)
            server.takeRequest()
            val item = """{"id":"r","personId":"p","personName":"Synthetic","leaveType":"annual","startOn":"2030-01-07","endOn":"2030-01-07","reason":"test","version":2,"durationMinutes":480,"policyName":"Annual","currentStep":1,"stepCount":1,"approvers":[{"userId":"reviewer","name":"Reviewer","decision":"pending"}]}"""
            server.enqueue(MockResponse().setBody("""{"code":0,"data":{"items":[$item],"nextCursor":null}}"""))
            val page = api.reassignedLeaveInbox("company", "reviewer")
            assertEquals("r", page.items.single().id)
            val inbox = server.takeRequest()
            assertEquals("v1", inbox.getHeader("X-WorkPass-Leave-Reassignment"))
            assertEquals("reassignment-candidate", inbox.requestUrl?.queryParameter("view"))
            server.enqueue(MockResponse().setBody("""{"code":0,"data":{"items":[$item],"nextCursor":null}}"""))
            assertEquals("r", api.reassignedLeaveInbox("company", "reviewer", requestId = "r").items.single().id)
            assertEquals("r", server.takeRequest().requestUrl?.queryParameter("id"))
            server.enqueue(MockResponse().setBody("""{"code":0,"data":{"items":[$item],"nextCursor":null}}"""))
            assertEquals("invalid_response", runCatching { api.reassignedLeaveInbox("company", "reviewer", requestId = "other") }.exceptionOrNull()?.message)
            server.takeRequest()
            server.enqueue(MockResponse().setBody("""{"code":0,"data":{"items":[$item,$item],"nextCursor":null}}"""))
            assertEquals("invalid_response", runCatching { api.reassignedLeaveInbox("company", "reviewer") }.exceptionOrNull()?.message)
            server.takeRequest()
            server.enqueue(MockResponse().setBody("""{"code":0,"data":{"items":[$item],"nextCursor":null}}"""))
            assertEquals("invalid_response", runCatching { api.reassignedLeaveInbox("company", "other-user") }.exceptionOrNull()?.message)
            server.takeRequest()
            assertEquals("invalid_request", runCatching { api.reviewReassignedLeave("company", "r", 2, "approved", "  ") }.exceptionOrNull()?.message)
            assertNull(server.takeRequest(200, TimeUnit.MILLISECONDS))
            server.enqueue(MockResponse().setBody("""{"code":0,"data":{"id":"r"}}"""))
            api.reviewReassignedLeave("company", "r", 2, "approved", " Done ")
            val review = server.takeRequest()
            assertEquals("v1", review.getHeader("X-WorkPass-Leave-Reassignment"))
            assertTrue(review.body.readUtf8().contains("\"reason\":\"Done\""))
        }
    }
}
