package com.workpasshub.android

import com.workpasshub.android.data.LeaveMedicalMetadata
import com.workpasshub.android.data.ApiException
import com.workpasshub.android.data.WorkPassApi
import com.workpasshub.android.ui.leaveUploadRetryKey
import kotlinx.coroutines.runBlocking
import okhttp3.CookieJar
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.*
import org.junit.Test

class LeaveAttachmentContractTest {
    @Test fun uncertainUploadReusesOnlyTheSameFileAndDetails() {
        var generated = 0
        val create = { generated++; "fresh" }
        assertEquals("fresh", leaveUploadRetryKey("file-a", null, create))
        val pending = "file-a" to "existing"
        assertEquals("existing", leaveUploadRetryKey("file-a", pending, create))
        assertNull(leaveUploadRetryKey("file-b", pending, create))
        assertEquals(1, generated)
    }
    @Test fun listAndUploadBindCompanyAndRequestWithoutTrustingAFileUrl() = runBlocking {
        MockWebServer().use { server ->
            val base = server.url("/").newBuilder().host("127.0.0.1").build().toString()
            val api = WorkPassApi(base, CookieJar.NO_COOKIES) { "zh" }
            val record = """{"id":"proof-a","requestId":"leave-a","filename":"proof.pdf","mime":"application/pdf","size":6,"createdAt":1}"""
            server.enqueue(MockResponse().setBody("""{"code":0,"data":[$record]}"""))
            assertEquals("proof-a", api.leaveAttachments("company-a", "leave-a").single().id)
            val get = server.takeRequest()
            assertEquals("/api/hr/leave-attachments", get.requestUrl!!.encodedPath)
            assertEquals("company-a", get.requestUrl!!.queryParameter("companyId"))
            assertEquals("leave-a", get.requestUrl!!.queryParameter("requestId"))
            server.enqueue(MockResponse().setBody("""{"code":0,"data":$record}"""))
            assertEquals("proof-a", api.uploadLeaveAttachment("company-a", "leave-a", "upload-a", "proof.pdf", "application/pdf", "%PDF-1".toByteArray()).id)
            val post = server.takeRequest()
            assertEquals("POST", post.method)
            val form = post.body.readUtf8()
            assertTrue(form.contains("name=\"companyId\"") && form.contains("company-a"))
            assertTrue(form.contains("name=\"requestId\"") && form.contains("leave-a"))
            assertTrue(form.contains("name=\"clientUploadId\"") && form.contains("upload-a"))
            assertTrue(post.getHeader("Content-Type")!!.startsWith("multipart/form-data"))
            assertEquals("zh", post.getHeader("X-Hr-Locale"))
        }
    }
    @Test fun optionalMetadataIsSentAndReturnedWithoutBreakingOlderServers() = runBlocking {
        MockWebServer().use { server ->
            val api = WorkPassApi(server.url("/").newBuilder().host("127.0.0.1").build().toString(), CookieJar.NO_COOKIES)
            val medical = LeaveMedicalMetadata.fromInputs("2026-11-03", "2", " Synthetic Clinic ")
            val base = """{"id":"proof-a","requestId":"leave-a","filename":"proof.pdf","mime":"application/pdf","size":6,"createdAt":1"""
            server.enqueue(MockResponse().setBody("""{"code":0,"data":$base,"medical":{"certificateDate":"2026-11-03","certificateDays":2,"clinic":"Synthetic Clinic"}}}"""))
            val result = api.uploadLeaveAttachment("company-a", "leave-a", "upload-a", "proof.pdf", "application/pdf", "%PDF-1".toByteArray(), medical)
            assertEquals(medical, result.medical)
            val form = server.takeRequest().body.readUtf8()
            listOf("certificateDate", "2026-11-03", "certificateDays", "Synthetic Clinic").forEach { assertTrue(form.contains(it)) }
            server.enqueue(MockResponse().setBody("""{"code":0,"data":$base}}"""))
            assertNull(api.uploadLeaveAttachment("company-a", "leave-a", "upload-b", "proof.pdf", "application/pdf", "%PDF-1".toByteArray(), medical).medical)
        }
    }
    @Test fun metadataValidationDoesNotInventValues() {
        assertTrue(LeaveMedicalMetadata.fromInputs("", "", " ").isEmpty)
        listOf(Triple("2026-02-30", "1", "x"), Triple("2026-01-01", "0", "x"), Triple("", "366", "x"), Triple("", "01", "x"), Triple("", "", "x".repeat(181))).forEach { (d,n,c) ->
            assertTrue(runCatching { LeaveMedicalMetadata.fromInputs(d,n,c) }.isFailure)
        }
        assertEquals(365, LeaveMedicalMetadata.fromInputs("2026-12-31", "365", "").certificateDays)
    }
    @Test fun rejectedDownloadsNeverExposeServerResponseAsMedicalBytes() = runBlocking {
        MockWebServer().use { server ->
            val api = WorkPassApi(server.url("/").newBuilder().host("127.0.0.1").build().toString(), CookieJar.NO_COOKIES)
            server.enqueue(MockResponse().setResponseCode(403).setBody("{\"code\":-1}"))
            val failure = runCatching { api.leaveAttachmentFile("company-a", "proof-a") }.exceptionOrNull()
            assertTrue(failure is ApiException)
            assertEquals(403, (failure as ApiException).status)
        }
    }
}
