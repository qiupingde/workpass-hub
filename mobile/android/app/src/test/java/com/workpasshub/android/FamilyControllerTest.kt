package com.workpasshub.android

import com.workpasshub.android.data.*
import com.workpasshub.android.ui.profile.*
import kotlinx.coroutines.*
import okhttp3.CookieJar
import okhttp3.mockwebserver.*
import org.junit.Assert.*
import org.junit.Test
import java.net.InetAddress
import java.util.concurrent.TimeUnit

class FamilyControllerTest {
    private class Backend : Dispatcher() {
        var person = "person"; var enabled = true; var delay = 0L
        @Volatile var capabilityCalls = 0
        override fun dispatch(request: RecordedRequest): MockResponse {
            if (request.requestUrl!!.encodedPath == "/api/hr/family-correction-candidate") { capabilityCalls++; return MockResponse().setResponseCode(404).setBody("{}") }
            val item = if (enabled) """[{"id":"f1","personId":"$person","version":1,"name":"Synthetic","relation":"child","birthDate":"2016-04-03","createdAt":20}]""" else "[]"
            val body = """{"code":0,"data":{"companyId":"company","personId":"$person","enabled":$enabled,"items":$item,"nextCursor":null}}"""
            return MockResponse().setResponseCode(200).setBody(body).setBodyDelay(delay, TimeUnit.MILLISECONDS)
        }
    }
    @Test fun acceptsOnlyOwnRecordsAndClearsOnIdentityChange() = runBlocking {
        MockWebServer().use { server ->
            val backend = Backend(); server.dispatcher = backend; server.start(InetAddress.getByName("127.0.0.1"), 0)
            var boot = Bootstrap(User("user"), company = Company("company", "Synthetic"), membership = Membership("member", "employee", "person"), permissions = listOf("self.read"))
            val api = WorkPassApi("http://127.0.0.1:${server.port}/", CookieJar.NO_COOKIES)
            val controller = FamilyController(this, { api }, { boot }) { }
            suspend fun idle() { withTimeout(8000) { while (controller.state.value?.loading == true) delay(5) } }
            try {
                controller.open(); idle(); assertEquals("Synthetic", controller.state.value!!.items.single().name)
                val request = server.takeRequest(); assertEquals("mine", request.requestUrl!!.queryParameter("view")); assertNull(request.requestUrl!!.queryParameter("personId"))
                backend.person = "foreign"; controller.refresh(); idle(); assertTrue(controller.state.value!!.error); assertTrue(controller.state.value!!.items.isEmpty())
                backend.person = "person"; backend.enabled = false; controller.refresh(); idle(); assertFalse(controller.state.value!!.enabled); assertTrue(controller.state.value!!.items.isEmpty())
                backend.enabled = true; backend.delay = 200; val before = backend.capabilityCalls
                controller.refresh(); delay(30); boot = boot.copy(company = Company("other", "Other"))
                withTimeout(3000) { while (controller.state.value != null) delay(5) }
                assertNull(controller.state.value); assertEquals(before, backend.capabilityCalls)
            } finally { controller.clear() }
        }
    }
}
