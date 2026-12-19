package com.workpasshub.android.ui.profile

import com.workpasshub.android.data.*
import kotlinx.coroutines.*
import okhttp3.CookieJar
import okhttp3.mockwebserver.*
import org.junit.Assert.*
import org.junit.Test
import java.net.InetAddress

class FamilyCorrectionWriteTest {
    private class Store : PrivatePreferences {
        val values = mutableMapOf<String, String>()
        var fail = false
        override fun get(name: String) = values[name]
        override fun putDurable(name: String, value: String?) {
            if (fail) error("storage unavailable")
            if (value == null) values.remove(name) else values[name] = value
        }
    }
    private class Backend : Dispatcher() {
        val commands = mutableListOf<String>()
        var confirmed = false
        override fun dispatch(request: RecordedRequest): MockResponse {
            val url = request.requestUrl!!
            if (url.encodedPath == "/api/hr/family") return MockResponse().setBody("""{"code":0,"data":{"companyId":"company","personId":"person","enabled":true,"items":[{"id":"f1","personId":"person","version":1,"name":"Original","relation":"child","birthDate":null,"createdAt":20}],"nextCursor":null}}""")
            if (request.method == "GET") return MockResponse().setBody("""{"code":0,"data":{"version":1,"companyId":"company","userId":"user","personId":"person"}}""")
            val body = request.body.readUtf8(); synchronized(commands) { commands.add(body) }
            return if (body.contains("\"action\":\"recover\"")) {
                if (confirmed) MockResponse().setBody("""{"code":0,"data":{"outcome":"confirmed","operation":"submit","requestId":"r1","version":1}}""")
                else MockResponse().setBody("""{"code":0,"data":{"outcome":"unresolved"}}""")
            } else MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST)
        }
    }
    @Test fun uncertainSubmissionSurvivesRestartWithoutPersonalDataAndUnresolvedDoesNotUnlock() = runBlocking {
        MockWebServer().use { server ->
            val backend = Backend(); server.dispatcher = backend; server.start(InetAddress.getByName("127.0.0.1"), 0)
            val boot = Bootstrap(User("user"), company = Company("company", "Synthetic"), membership = Membership("member", "employee", "person"), permissions = listOf("self.read"))
            val api = WorkPassApi("http://127.0.0.1:${server.port}/", CookieJar.NO_COOKIES)
            val store = Store(); val controller = FamilyController(this, { api }, { boot }, store) { }
            suspend fun idle() { withTimeout(10000) { while (controller.state.value?.let { it.loading || it.historyLoading || it.actionLoading } == true) delay(5) } }
            try {
                controller.open(); idle(); assertTrue(controller.state.value!!.writeAvailable)
                controller.startEdit(controller.state.value!!.items.single())
                val draft = controller.editDraft!!; draft.name = "Private synthetic name"; draft.reason = "Private synthetic reason"
                store.fail = true; assertFalse(controller.submitDraft(draft)); assertTrue(backend.commands.isEmpty())
                store.fail = false; assertTrue(controller.submitDraft(draft)); idle()
                assertNotNull(controller.state.value!!.pending); assertTrue(controller.state.value!!.canRetry)
                val saved = store.values.values.single(); assertFalse(saved.contains("Private")); assertFalse(saved.contains("reason"))
                val first = backend.commands.single()
                controller.transmit(); idle(); assertEquals(first, backend.commands.last())
                controller.clear(); controller.open(); idle()
                assertNotNull(controller.state.value!!.pending); assertFalse(controller.state.value!!.canRetry)
                controller.recover(); idle(); assertEquals("unresolved", controller.state.value!!.actionNotice)
                controller.startEdit(controller.state.value!!.items.single()); assertNull(controller.editDraft)
                backend.confirmed = true; controller.recover(); idle()
                assertNull(controller.state.value!!.pending); assertTrue(store.values.isEmpty())
                assertEquals("confirmed", controller.state.value!!.actionNotice)
            } finally { controller.clear() }
        }
    }
}
