package com.workpasshub.android

import com.workpasshub.android.data.*
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import okhttp3.CookieJar
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.*
import org.junit.Test
import java.util.Locale

class EmployeeLoginContractTest {
    @Test fun companyDiscoveryDoesNotAttachEmployeeCredentialsAndEncodesSearch() = runBlocking {
        MockWebServer().use { server ->
            server.enqueue(MockResponse().setBody("""{"code":0,"data":{"items":[{"id":"tenant-a","name":"Demo Company","code":"DEMO"}]}}"""))
            val result = WorkPassApi(server.url("/").newBuilder().host("127.0.0.1").build().toString(), CookieJar.NO_COOKIES).searchLoginCompanies("  Demo & Co  ")
            assertEquals("tenant-a", result.items.single().id)
            val sent = server.takeRequest()
            assertEquals("Demo & Co", sent.requestUrl!!.queryParameter("search"))
            assertNull(sent.getHeader("Cookie"))
            assertNull(sent.getHeader("Authorization"))
        }
    }
    @Test fun employeeLoginBindsSelectedTenantAndDoesNotSendEmail() = runBlocking {
        MockWebServer().use { server ->
            server.enqueue(MockResponse().setBody("""{"code":0,"data":{"companyId":"tenant-b","requiresPasswordChange":true}}"""))
            val result = WorkPassApi(server.url("/").newBuilder().host("127.0.0.1").build().toString(), CookieJar.NO_COOKIES).signInEmployee("tenant-b", " emp-demo ", "sample-password-not-real")
            assertTrue(result.requiresPasswordChange)
            assertEquals("tenant-b", result.companyId)
            val sent = server.takeRequest()
            assertEquals("/api/hr/mobile/sign-in", sent.path)
            val body = Json.parseToJsonElement(sent.body.readUtf8()).jsonObject
            assertEquals(setOf("companyId", "employeeNumber", "password"), body.keys)
            assertEquals("tenant-b", body["companyId"]!!.jsonPrimitive.content)
            assertEquals("EMP-DEMO", body["employeeNumber"]!!.jsonPrimitive.content)
            assertEquals("POST", sent.method)
        }
    }
    @Test fun rejectedEmployeeCredentialsNeverBecomeSuccessfulBootstrap() = runBlocking {
        MockWebServer().use { server ->
            server.enqueue(MockResponse().setResponseCode(401).setBody("""{"code":-1,"message":"employee_login_error"}"""))
            val error = runCatching { WorkPassApi(server.url("/").newBuilder().host("127.0.0.1").build().toString(), CookieJar.NO_COOKIES).signInEmployee("tenant-b", "EMP-DEMO", "not-a-real-password") }.exceptionOrNull()
            assertTrue(error is ApiException)
            assertEquals(401, (error as ApiException).status)
            assertEquals(1, server.requestCount)
        }
    }
    @Test fun passwordChangeGateSurvivesRestoredSessionResponse() = runBlocking {
        MockWebServer().use { server ->
            server.enqueue(MockResponse().setResponseCode(403).setBody("""{"code":-1,"message":"Change password","reasonCode":"employee_password_change_required"}"""))
            val error = runCatching { WorkPassApi(server.url("/").newBuilder().host("127.0.0.1").build().toString(), CookieJar.NO_COOKIES).bootstrap("tenant-a") }.exceptionOrNull()
            assertTrue(error is ApiException)
            assertEquals("employee_password_change_required", (error as ApiException).reasonCode)
        }
    }
    @Test fun passwordChangeRetainsTheSelectedTenant() = runBlocking {
        MockWebServer().use { server ->
            server.enqueue(MockResponse().setBody("""{"code":0,"data":{"companyId":"tenant-b","requiresPasswordChange":false}}"""))
            val api = WorkPassApi(server.url("/").newBuilder().host("127.0.0.1").build().toString(), CookieJar.NO_COOKIES)
            val result = api.changeEmployeePassword(" current-demo-password ", " new-demo-password ", companyId = "tenant-b")
            val sent = server.takeRequest()
            assertEquals("POST", sent.method)
            assertEquals("/api/hr/mobile/change-password", sent.path)
            val body = Json.parseToJsonElement(sent.body.readUtf8()).jsonObject
            assertEquals(setOf("currentPassword", "newPassword", "companyId"), body.keys)
            assertEquals("tenant-b", body.getValue("companyId").jsonPrimitive.content)
            assertEquals(" current-demo-password ", body.getValue("currentPassword").jsonPrimitive.content)
            assertEquals(" new-demo-password ", body.getValue("newPassword").jsonPrimitive.content)
            assertEquals("tenant-b", result.companyId)
            assertFalse(result.requiresPasswordChange)
            assertEquals(1, server.requestCount)
        }
    }
    @Test fun legacyPasswordChangeOmitsTheOptionalCompanyField() = runBlocking {
        MockWebServer().use { server ->
            server.enqueue(MockResponse().setBody("""{"code":0,"data":{"companyId":"tenant-a","requiresPasswordChange":false}}"""))
            val api = WorkPassApi(server.url("/").newBuilder().host("127.0.0.1").build().toString(), CookieJar.NO_COOKIES)
            val result = api.changeEmployeePassword("current-demo-password", "new-demo-password")
            val sent = server.takeRequest()
            assertEquals("POST", sent.method)
            assertEquals("/api/hr/mobile/change-password", sent.path)
            val body = Json.parseToJsonElement(sent.body.readUtf8()).jsonObject
            assertEquals(setOf("currentPassword", "newPassword"), body.keys)
            assertFalse(body.containsKey("companyId"))
            assertEquals("tenant-a", result.companyId)
            assertEquals(1, server.requestCount)
        }
    }
    @Test fun employeeNumberNormalizationIsIndependentOfDeviceLanguage() {
        val old = Locale.getDefault()
        try { Locale.setDefault(Locale.forLanguageTag("tr-TR")); assertEquals("EMP-ID", normalizedEmployeeNumber(" emp-id ")) }
        finally { Locale.setDefault(old) }
    }
}
