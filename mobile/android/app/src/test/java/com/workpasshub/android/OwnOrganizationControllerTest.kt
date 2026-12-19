package com.workpasshub.android

import com.workpasshub.android.data.*
import com.workpasshub.android.ui.profile.OwnOrganizationController
import kotlinx.coroutines.*
import okhttp3.CookieJar
import okhttp3.mockwebserver.*
import org.junit.Assert.*
import org.junit.Test
import java.net.InetAddress
import java.util.concurrent.TimeUnit

class OwnOrganizationControllerTest {
    private class Backend : Dispatcher() {
        var person = "person"
        var delay = 0L
        var badTranslation = false
        override fun dispatch(request: RecordedRequest): MockResponse {
            val language = if (badTranslation) "unknown" else "zh"
            return MockResponse().setBody("""{"code":0,"data":{"companyId":"company","personId":"$person","department":{"name":"Operations","nameTranslations":{"$language":"运营部"},"active":true},"position":null,"groups":[]}}""").setBodyDelay(delay, TimeUnit.MILLISECONDS)
        }
    }
    private class Harness(scope: CoroutineScope, server: MockWebServer) {
        var boot = Bootstrap(User("user"), company = Company("company", "Synthetic"), membership = Membership("member", "employee", "person"), permissions = listOf("self.read"), capabilities = Capabilities(canReadOwnOrganization = true))
        val api = WorkPassApi("http://127.0.0.1:${server.port}/", CookieJar.NO_COOKIES)
        val controller = OwnOrganizationController(scope, { api }, { boot }) { }
        suspend fun idle() { withTimeout(8000) { while (controller.state.value?.loading == true) delay(10) } }
    }
    private suspend fun exercise(scope: CoroutineScope, block: suspend (Harness, Backend, MockWebServer) -> Unit) {
        val server = MockWebServer(); val backend = Backend(); server.dispatcher = backend
        server.start(InetAddress.getByName("127.0.0.1"), 0)
        val h = Harness(scope, server)
        try { block(h, backend, server) } finally { h.controller.clear(); server.shutdown() }
    }
    @Test fun readsOnlyOwnCompanyAndRejectsForeignOrMalformedResults() = runBlocking { exercise(this) { h, backend, server ->
        h.controller.open(); h.idle(); assertEquals("Operations", h.controller.state.value!!.data!!.department!!.name)
        val request = server.takeRequest(2, TimeUnit.SECONDS)!!
        assertEquals("organization", request.requestUrl!!.queryParameter("scope")); assertEquals("company", request.requestUrl!!.queryParameter("companyId"))
        backend.person = "foreign"; h.controller.refresh(); h.idle(); assertTrue(h.controller.state.value!!.error); assertNull(h.controller.state.value!!.data)
        backend.person = "person"; backend.badTranslation = true; h.controller.refresh(); h.idle(); assertTrue(h.controller.state.value!!.error); assertNull(h.controller.state.value!!.data)
    } }
    @Test fun capabilityAndCompanySwitchCannotRetainOldData() = runBlocking { exercise(this) { h, backend, _ ->
        h.boot = h.boot.copy(capabilities = Capabilities()); h.controller.open(); assertNull(h.controller.state.value)
        h.boot = h.boot.copy(capabilities = Capabilities(canReadOwnOrganization = true)); backend.delay = 200
        h.controller.open(); delay(30); h.boot = h.boot.copy(company = Company("other", "Other")); delay(500)
        assertNull(h.controller.state.value)
    } }
}
