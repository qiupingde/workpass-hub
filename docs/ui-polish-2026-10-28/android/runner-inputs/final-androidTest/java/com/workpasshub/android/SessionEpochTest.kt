package com.workpasshub.android

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.workpasshub.android.data.*
import kotlinx.coroutines.*
import okhttp3.Cookie
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.util.UUID
import java.util.concurrent.TimeUnit

@RunWith(AndroidJUnit4::class)
class SessionEpochTest {
    private val context get() = InstrumentationRegistry.getInstrumentation().targetContext
    @Test fun retiredCookieJarCannotWriteOrClearTheNewAccountCookie() {
        val name = "qa-session-epoch-${UUID.randomUUID()}"
        try {
            val store = SessionStore(context, name); val url = "https://learning.invalid/".toHttpUrl()
            fun cookie(value: String) = Cookie.Builder().name("isolated").value(value).domain(url.host).path("/").expiresAt(System.currentTimeMillis() + 600000).build()
            val old = PersistentCookieJar(store, url); old.saveFromResponse(url, listOf(cookie("old-account")))
            old.clear()
            val current = PersistentCookieJar(store, url); current.saveFromResponse(url, listOf(cookie("new-account")))
            old.saveFromResponse(url, listOf(cookie("late-old-response"))); old.clear()
            assertTrue(old.loadForRequest(url).isEmpty())
            assertEquals("new-account", PersistentCookieJar(store, url).loadForRequest(url).single().value)
        } finally { context.deleteSharedPreferences(name) }
    }
    @Test fun delayedOldHttpResponseCannotRestoreOrExposeTheOldSession() = runBlocking {
        val name = "qa-session-epoch-${UUID.randomUUID()}"
        try {
            MockWebServer().use { server ->
                server.start(java.net.InetAddress.getByName("127.0.0.1"), 0)
                val address = "http://127.0.0.1:${server.port}/"; val url = address.toHttpUrl()
                val store = SessionStore(context, name); val api = WorkPassApi(store, address, true)
                server.enqueue(MockResponse().setHeadersDelay(500, TimeUnit.MILLISECONDS).setHeader("Set-Cookie", "isolated=late-old-cookie; Max-Age=600; Path=/").setBody("""{"code":0,"data":{"user":{"id":"old-user"}}}"""))
                val result = async { runCatching { api.bootstrap() } }
                assertNotNull(withContext(Dispatchers.IO) { server.takeRequest(3, TimeUnit.SECONDS) })
                api.clearSession()
                val fresh = PersistentCookieJar(store, url)
                fresh.saveFromResponse(url, listOf(Cookie.Builder().name("isolated").value("new-cookie").domain(url.host).path("/").expiresAt(System.currentTimeMillis() + 600000).build()))
                assertTrue(result.await().exceptionOrNull() is CancellationException)
                assertEquals("new-cookie", PersistentCookieJar(store, url).loadForRequest(url).single().value)
            }
        } finally { context.deleteSharedPreferences(name) }
    }
}
