package com.workpasshub.android

import com.workpasshub.android.data.*
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import okhttp3.CookieJar
import okhttp3.Cookie
import okhttp3.HttpUrl
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.*
import org.junit.Test

class MobileTransportTest {
    @Test fun leaveNoticeQueriesExactRecordWithinCompanyAndDoesNotMaskDenial() = runBlocking {
        MockWebServer().use { server ->
            server.start(java.net.InetAddress.getByName("127.0.0.1"), 0)
            val api = WorkPassApi("http://127.0.0.1:${server.port}/", CookieJar.NO_COOKIES)
            server.enqueue(MockResponse().setBody("""{"code":0,"data":{"items":[],"total":0,"page":1,"pageSize":20,"canReview":true}}"""))
            api.leaves("company-a", "review", requestId = "request-a")
            val request = server.takeRequest()
            assertEquals("company-a", request.requestUrl?.queryParameter("companyId"))
            assertEquals("review", request.requestUrl?.queryParameter("scope"))
            assertEquals("request-a", request.requestUrl?.queryParameter("id"))
            server.enqueue(MockResponse().setResponseCode(403).setBody("""{"code":-1,"message":"Access denied"}"""))
            val error = runCatching { api.leaves("company-b", "review", requestId = "request-a") }.exceptionOrNull()
            assertTrue(error is ApiException)
            assertEquals(403, (error as ApiException).status)
            val second = server.takeRequest()
            assertEquals("company-b", second.requestUrl?.queryParameter("companyId"))
            assertEquals("request-a", second.requestUrl?.queryParameter("id"))
        }
    }
    @Test fun storedCookieOnlyAllowsRestoreAttemptAndDoesNotSuppressUnauthorized() = runBlocking {
        MockWebServer().use { server ->
            server.start(java.net.InetAddress.getByName("127.0.0.1"), 0)
            val address="http://127.0.0.1:${server.port}/"
            assertFalse(WorkPassApi(address,CookieJar.NO_COOKIES).hasStoredCookies())
            val cookie=Cookie.Builder().name("test_session").value("synthetic-expired-session").hostOnlyDomain("127.0.0.1").build()
            val jar=object: CookieJar {
                override fun saveFromResponse(url: HttpUrl,cookies: List<Cookie>) {}
                override fun loadForRequest(url: HttpUrl)=listOf(cookie)
            }
            val api=WorkPassApi(address,jar)
            assertTrue(api.hasStoredCookies())
            server.enqueue(MockResponse().setResponseCode(401).setBody("""{"code":-1,"message":"Unauthorized"}"""))
            val error=runCatching { api.bootstrap() }.exceptionOrNull()
            assertTrue(error is ApiException);assertEquals(401,(error as ApiException).status)
        }
    }
    @Test fun leaveListUsesCompanyScopePagingAndOrigin() = runBlocking {
        MockWebServer().use { server ->
            server.start(java.net.InetAddress.getByName("127.0.0.1"), 0)
            server.enqueue(MockResponse().setBody("""{"code":0,"data":{"items":[],"total":0,"page":2,"pageSize":20,"canReview":true}}"""))
            val api = WorkPassApi("http://127.0.0.1:${server.port}/", CookieJar.NO_COOKIES)
            val result = api.leaves("company-a", "review", "pending", 2)
            assertEquals(2, result.page)
            assertTrue(result.canReview)
            val request = server.takeRequest()
            assertEquals("company-a", request.requestUrl?.queryParameter("companyId"))
            assertEquals("review", request.requestUrl?.queryParameter("scope"))
            assertEquals("pending", request.requestUrl?.queryParameter("status"))
            assertEquals("2", request.requestUrl?.queryParameter("page"))
            assertEquals("http://127.0.0.1:${server.port}/".removeSuffix("/"), request.getHeader("Origin"))
            assertTrue(request.getHeader("X-Hr-Locale") in setOf("en", "zh"))
        }
    }
    @Test fun leaveSubmissionRetainsIdempotencyKeyAndBusinessPayload() = runBlocking {
        MockWebServer().use { server ->
            server.start(java.net.InetAddress.getByName("127.0.0.1"), 0)
            server.enqueue(MockResponse().setBody("""{"code":0,"data":{"id":"leave-1"}}"""))
            val api = WorkPassApi("http://127.0.0.1:${server.port}/", CookieJar.NO_COOKIES)
            val data = buildJsonObject { put("leaveType", "annual"); put("startOn", "2026-10-27"); put("endOn", "2026-10-28"); put("reason", "Study"); put("idempotencyKey", "stable-intent-123") }
            api.leaveCommand("company-a", "submit", data)
            val request = server.takeRequest()
            assertEquals("POST", request.method)
            assertEquals("/api/hr/mobile/leave", request.path)
            val sent = Json.parseToJsonElement(request.body.readUtf8()).jsonObject
            assertEquals("company-a", sent["companyId"]?.jsonPrimitive?.content)
            assertEquals("submit", sent["action"]?.jsonPrimitive?.content)
            assertEquals(data, sent["data"])
        }
    }
    @Test fun staleVersionDoesNotBecomeSuccess() = runBlocking {
        MockWebServer().use { server ->
            server.start(java.net.InetAddress.getByName("127.0.0.1"), 0)
            server.enqueue(MockResponse().setResponseCode(409).setBody("""{"code":-1,"message":"This record was updated. Refresh."}"""))
            val api = WorkPassApi("http://127.0.0.1:${server.port}/", CookieJar.NO_COOKIES)
            val error = runCatching { api.leaveCommand("c", "cancel", buildJsonObject { put("id", "r"); put("version", 2) }) }.exceptionOrNull()
            assertTrue(error is ApiException)
            assertEquals(409, (error as ApiException).status)
            assertEquals("This record was updated. Refresh.", error.message)
        }
    }
    @Test fun inboxUnknownTimestampAndReadStateRemainDistinct() {
        val item = Json.decodeFromString<InboxItem>("""{"id":"n","kind":"leave","severity":"important","sourceType":"leave","sourceId":"r","createdAt":0,"readAt":null,"acknowledgedAt":null,"version":1,"data":{"status":"pending"}}""")
        assertEquals(0L, item.createdAt)
        assertNull(item.readAt)
        assertNull(item.acknowledgedAt)
        assertEquals("pending", item.data["status"]?.jsonPrimitive?.content)
    }
}
