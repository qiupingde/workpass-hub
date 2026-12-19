package com.workpasshub.android

import com.workpasshub.android.data.*
import com.workpasshub.android.ui.profile.FamilyController
import kotlinx.coroutines.*
import okhttp3.CookieJar
import okhttp3.mockwebserver.*
import org.junit.Assert.*
import org.junit.Test
import java.net.InetAddress

/** Local mock HTTP only: no real family data, sessions or production server. */
class FamilyCorrectionHistoryTest {
    private class Backend : Dispatcher() {
        @Volatile var capability = 200
        @Volatile var wrongUser = false
        @Volatile var wrongPerson = false
        @Volatile var historyStatus = 200
        override fun dispatch(request: RecordedRequest): MockResponse {
            val query = request.requestUrl!!
            if (query.encodedPath == "/api/hr/family") return MockResponse().setBody("""{"code":0,"data":{"companyId":"company","personId":"person","enabled":true,"items":[{"id":"f1","personId":"person","version":1,"name":"Synthetic","relation":"child","birthDate":null,"createdAt":20}],"nextCursor":null}}""")
            if (query.queryParameter("view") == "capability") {
                if (capability != 200) return MockResponse().setResponseCode(capability).setBody("{}")
                return MockResponse().setBody("""{"code":0,"data":{"version":1,"companyId":"company","userId":"${if (wrongUser) "other" else "user"}","personId":"person"}}""")
            }
            if (historyStatus != 200) return MockResponse().setResponseCode(historyStatus).setBody("{}")
            if (query.queryParameter("view") == "detail") return MockResponse().setBody("""{"code":0,"data":{"id":"r1","companyId":"company","personId":"${if (wrongPerson) "other" else "person"}","memberId":"f1","status":"pending","version":1,"createdAt":20,"before":{"name":"Original","relation":"child","birthDate":null},"proposed":{"name":"Corrected","relation":"child","birthDate":null},"reason":"Synthetic","stale":false,"review":null}}""")
            val status = if (query.queryParameter("status") == "closed") "approved" else "pending"
            val decided = if (status == "approved") "30" else "null"
            return MockResponse().setBody("""{"code":0,"data":{"items":[{"id":"r1","companyId":"company","personId":"${if (wrongPerson) "other" else "person"}","memberId":"f1","status":"$status","version":1,"createdAt":20,"decidedAt":$decided}],"nextCursor":null}}""")
        }
    }
    @Test fun capabilityAndHistoryAreSelfScopedAndFailClosed() = runBlocking {
        MockWebServer().use { server ->
            val backend = Backend(); server.dispatcher = backend; server.start(InetAddress.getByName("127.0.0.1"), 0)
            val boot = Bootstrap(User("user"), company = Company("company", "Synthetic"), membership = Membership("member", "employee", "person"), permissions = listOf("self.read"))
            val api = WorkPassApi("http://127.0.0.1:${server.port}/", CookieJar.NO_COOKIES)
            val controller = FamilyController(this, { api }, { boot }) { }
            suspend fun idle() { withTimeout(10000) { while (controller.state.value?.let { it.loading || it.historyLoading } == true) delay(5) } }
            try {
                backend.capability = 404; controller.open(); idle()
                assertFalse(controller.state.value!!.correctionsAvailable)
                assertEquals(1, controller.state.value!!.items.size)
                controller.loadHistory("pending"); assertNull(controller.state.value!!.historyStatus)
                backend.capability = 200; backend.wrongUser = true; controller.refresh(); idle()
                assertFalse(controller.state.value!!.correctionsAvailable)
                backend.wrongUser = false; controller.refresh(); idle()
                assertTrue(controller.state.value!!.correctionsAvailable)
                controller.loadHistory("pending"); idle()
                assertEquals("pending", controller.state.value!!.history.single().status)
                controller.loadHistoryDetail(controller.state.value!!.history.single()); idle()
                assertEquals("Corrected", controller.state.value!!.historyDetail!!.proposed.name)
                controller.closeHistoryDetail(); assertNull(controller.state.value!!.historyDetail)
                backend.wrongPerson = true; controller.loadHistoryDetail(controller.state.value!!.history.single()); idle()
                assertNull(controller.state.value!!.historyDetail); assertTrue(controller.state.value!!.historyError)
                backend.wrongPerson = false
                controller.loadHistory("closed"); idle()
                assertEquals("approved", controller.state.value!!.history.single().status)
                backend.wrongPerson = true; controller.loadHistory("pending"); idle()
                assertTrue(controller.state.value!!.historyError); assertTrue(controller.state.value!!.history.isEmpty())
                backend.wrongPerson = false; backend.historyStatus = 403; controller.loadHistory("pending"); idle()
                assertTrue(controller.state.value!!.error); assertFalse(controller.state.value!!.correctionsAvailable)
                assertTrue(controller.state.value!!.items.isEmpty()); assertTrue(controller.state.value!!.history.isEmpty())
            } finally { controller.clear() }
        }
    }
}
