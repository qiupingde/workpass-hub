package com.workpasshub.android

import com.workpasshub.android.data.*
import com.workpasshub.android.ui.profile.*
import kotlinx.coroutines.*
import okhttp3.CookieJar
import okhttp3.mockwebserver.*
import org.junit.Assert.*
import org.junit.Test
import java.net.InetAddress
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.TimeUnit

class WorkHistoryControllerTest {
    private class Backend : Dispatcher() {
        val calls = CopyOnWriteArrayList<RecordedRequest>()
        var person = "person"; var delay = 0L; var duplicate = false
        override fun dispatch(request: RecordedRequest): MockResponse {
            calls += request
            val more = request.requestUrl?.queryParameter("cursorId") != null
            val id = if (more && !duplicate) "second" else "first"
            val cursor = if (more) "null" else """{"id":"first","createdAt":20}"""
            val created = if (more && !duplicate) 10 else 20
            val body = """{"code":0,"data":{"companyId":"company","personId":"$person","items":[{"id":"$id","title":"Technician","issuer":"Employer","startOn":"2020-01-01","endOn":null,"createdAt":$created}],"nextCursor":$cursor}}"""
            return MockResponse().setResponseCode(200).setBody(body).setBodyDelay(delay, TimeUnit.MILLISECONDS)
        }
    }
    private class Harness(scope: CoroutineScope, server: MockWebServer, val backend: Backend) {
        var boot = Bootstrap(User("user"), company = Company("company", "Synthetic"), membership = Membership("member", "employee", "person"), permissions = listOf("self.read"))
        val api = WorkPassApi("http://127.0.0.1:${server.port}/", CookieJar.NO_COOKIES)
        val controller = WorkHistoryController(scope, { api }, { boot }) { }
        suspend fun idle() { withTimeout(8000) { while (controller.state.value?.loading == true) delay(5) } }
    }
    private suspend fun exercise(scope: CoroutineScope, block: suspend (Harness) -> Unit) = MockWebServer().use { server ->
        val backend = Backend(); server.dispatcher = backend; server.start(InetAddress.getByName("127.0.0.1"), 0)
        val h = Harness(scope, server, backend); try { block(h) } finally { h.controller.clear() }
    }
    @Test fun pagingUsesBoundCompanyAndRejectsDuplicateResults() = runBlocking { exercise(this) { h ->
        h.controller.open(); h.idle(); assertEquals("first", h.controller.state.value!!.items.single().id)
        val request = h.backend.calls.first(); assertEquals("work-history", request.requestUrl!!.queryParameter("scope")); assertEquals("company", request.requestUrl!!.queryParameter("companyId"))
        h.controller.refresh(more = true); h.idle(); assertEquals(listOf("first", "second"), h.controller.state.value!!.items.map { it.id })
        assertEquals("first", h.backend.calls.last().requestUrl!!.queryParameter("cursorId"))
        h.controller.refresh(); h.idle(); h.backend.duplicate = true; h.controller.refresh(more = true); h.idle()
        assertTrue(h.controller.state.value!!.error); assertTrue(h.controller.state.value!!.items.isEmpty())
    } }
    @Test fun foreignResultAndCompanySwitchNeverKeepHistory() = runBlocking { exercise(this) { h ->
        h.backend.person = "foreign"; h.controller.open(); h.idle(); assertTrue(h.controller.state.value!!.error); assertTrue(h.controller.state.value!!.items.isEmpty())
        h.backend.person = "person"; h.backend.delay = 200; h.controller.refresh(); delay(30)
        h.boot = h.boot.copy(company = Company("other", "Other")); delay(400); assertNull(h.controller.state.value)
    } }
}
