package com.workpasshub.android

import com.workpasshub.android.data.WorkPassApi
import com.workpasshub.android.data.ApiException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import okhttp3.CookieJar
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.Assert.*
import org.junit.Test
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

class LanguageTransportTest {
    private fun MockWebServer.address() = url("/").newBuilder().host("127.0.0.1").build().toString()

    @Test fun sameClientUsesCurrentEffectiveLanguageForEveryRequestWithOneSnapshot() = runBlocking {
        MockWebServer().use { server ->
            var tag = "en"
            var reads = 0
            val api = WorkPassApi(server.address(), CookieJar.NO_COOKIES) { reads++; tag }
            listOf("en", "zh", "bn", "ms", "th", "hi", "my", "ta").forEach { language ->
                tag = language
                server.enqueue(MockResponse().setBody("{}"))
                api.request("api/test", raw = true)
                val sent = server.takeRequest(5, TimeUnit.SECONDS)!!
                assertEquals(language, sent.getHeader("Accept-Language"))
                assertEquals(language, sent.getHeader("X-Hr-Locale"))
            }
            assertEquals(8, reads)
            assertEquals(8, server.requestCount)
        }
    }

    @Test fun multipartUploadAndBinaryDownloadUseTheSameLanguageContract() = runBlocking {
        MockWebServer().use { server ->
            val api = WorkPassApi(server.address(), CookieJar.NO_COOKIES) { "my" }
            server.enqueue(MockResponse().setBody("""{"code":0,"data":{"id":"file-id","filename":"test.pdf","mime":"application/pdf","size":1,"sha256":"test-hash","purpose":"evidence","createdAt":1}}"""))
            api.uploadAttendanceFile("company", "person", "2026-10-28", "evidence", "upload", "test.pdf", "application/pdf", byteArrayOf(1))
            server.enqueue(MockResponse().setBody("content"))
            assertEquals("content", api.attendanceFile("company", "file-id").decodeToString())
            repeat(2) {
                val sent = server.takeRequest(5, TimeUnit.SECONDS)!!
                assertEquals("my", sent.getHeader("Accept-Language"))
                assertEquals("my", sent.getHeader("X-Hr-Locale"))
            }
            assertEquals(2, server.requestCount)
        }
    }

    @Test fun languageChangeWhileRequestIsInFlightDoesNotCancelOrReplayIt() = runBlocking {
        MockWebServer().use { server ->
            val tag = AtomicReference("bn")
            val release = CountDownLatch(1)
            server.dispatcher = object : Dispatcher() {
                override fun dispatch(request: RecordedRequest): MockResponse {
                    check(release.await(5, TimeUnit.SECONDS))
                    return MockResponse().setBody("{}")
                }
            }
            val api = WorkPassApi(server.address(), CookieJar.NO_COOKIES, tag::get)
            try {
                val pending = async(Dispatchers.IO) { api.request("api/test", raw = true) }
                val first = server.takeRequest(5, TimeUnit.SECONDS)!!
                tag.set("th")
                release.countDown()
                pending.await()
                assertEquals("bn", first.getHeader("Accept-Language"))
                assertEquals("bn", first.getHeader("X-Hr-Locale"))
                assertEquals(1, server.requestCount)
                api.request("api/test", raw = true)
                assertEquals("th", server.takeRequest(5, TimeUnit.SECONDS)!!.getHeader("X-Hr-Locale"))
                assertEquals(2, server.requestCount)
            } finally { release.countDown() }
        }
    }

    @Test fun oldLanguageErrorKeepsOriginalTextAndLanguageWithoutReplayingMutation() = runBlocking {
        MockWebServer().use { server ->
            val tag = AtomicReference("en")
            val release = CountDownLatch(1)
            server.dispatcher = object : Dispatcher() {
                override fun dispatch(request: RecordedRequest): MockResponse {
                    check(release.await(5, TimeUnit.SECONDS))
                    return MockResponse().setResponseCode(409).setHeader("Content-Language", "en")
                        .setBody("""{"code":-1,"message":"Balance changed; review the new balance.","reasonCode":"balance_changed"}""")
                }
            }
            val api = WorkPassApi(server.address(), CookieJar.NO_COOKIES, tag::get)
            try {
                val pending = async(Dispatchers.IO) { runCatching { api.request("api/test", kotlinx.serialization.json.buildJsonObject {}) } }
                assertEquals("POST", server.takeRequest(5, TimeUnit.SECONDS)!!.method)
                tag.set("th"); release.countDown()
                val error = pending.await().exceptionOrNull() as ApiException
                assertEquals("Balance changed; review the new balance.", error.message)
                assertEquals("en", error.responseLanguage)
                assertEquals("balance_changed", error.reasonCode)
                assertEquals(409, error.status)
                assertEquals(1, server.requestCount)
            } finally { release.countDown() }
        }
    }

    @Test fun missingResponseLanguageFallsBackToTheSentHeaderAndHonorsExplicitServerLanguage() = runBlocking {
        MockWebServer().use { server ->
            val api = WorkPassApi(server.address(), CookieJar.NO_COOKIES) { "th" }
            server.enqueue(MockResponse().setResponseCode(400).setBody("""{"message":"Original reply"}"""))
            val first = runCatching { api.request("api/test") }.exceptionOrNull() as ApiException
            assertEquals("th", first.responseLanguage)
            server.enqueue(MockResponse().setResponseCode(400).setHeader("Content-Language", "en-US").setBody("""{"message":"Original reply"}"""))
            val second = runCatching { api.request("api/test") }.exceptionOrNull() as ApiException
            assertEquals("en", second.responseLanguage)
            assertEquals("Original reply", second.message)
        }
    }

    @Test fun longBurmeseAndTamilServiceErrorsRetainDetailAndRespectTheSharedLimit() = runBlocking {
        MockWebServer().use { server ->
            for ((language, phrase) in listOf("my" to "မြန်မာဘာသာဖြင့် မှားယွင်းမှုကို ပြန်လည်စစ်ဆေးပါ။ ", "ta" to "பதிவை மீண்டும் சரிபார்க்கவும். ")) {
                val api = WorkPassApi(server.address(), CookieJar.NO_COOKIES) { language }
                val fullDetail = phrase.repeat(20)
                assertTrue(fullDetail.length in 301 until ApiException.MESSAGE_LIMIT)
                fun envelope(message: String) = buildJsonObject {
                    put("code", -1); put("message", message); put("reasonCode", "source_changed")
                }.toString()
                server.enqueue(MockResponse().setResponseCode(409).setHeader("Content-Language", language).setBody(envelope(fullDetail)))
                val preserved = runCatching { api.request("api/test") }.exceptionOrNull() as ApiException
                assertEquals(fullDetail, preserved.message)
                assertEquals(language, preserved.responseLanguage)
                assertEquals("source_changed", preserved.reasonCode)
                assertEquals(409, preserved.status)
                val overLimit = phrase.repeat(100)
                assertTrue(overLimit.length > ApiException.MESSAGE_LIMIT)
                server.enqueue(MockResponse().setHeader("Content-Language", language).setBody(envelope(overLimit)))
                val bounded = runCatching { api.request("api/test") }.exceptionOrNull() as ApiException
                assertEquals(overLimit.take(ApiException.MESSAGE_LIMIT), bounded.message)
                assertEquals(2000, bounded.message!!.length)
                assertEquals("source_changed", bounded.reasonCode)
                assertEquals(200, bounded.status)
            }
            assertEquals(4, server.requestCount)
        }
    }
}
