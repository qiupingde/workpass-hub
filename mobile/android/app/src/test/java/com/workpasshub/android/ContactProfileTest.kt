package com.workpasshub.android

import com.workpasshub.android.data.*
import com.workpasshub.android.ui.profile.*
import kotlinx.coroutines.*
import kotlinx.serialization.json.*
import okhttp3.CookieJar
import okhttp3.mockwebserver.*
import org.junit.Assert.*
import org.junit.Test
import java.net.InetAddress
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.TimeUnit

class ContactProfileTest {
    @Test fun rejectsInvalidPhonesBeforePersistence() = runBlocking { test(this) { h ->
        h.backend.empty = true; h.c.open(); h.idle()
        for (key in listOf("phone", "emergencyContactPhone")) {
            for (value in listOf("ssjsj", "12345-", "１２３４５６", "123456x", "1".repeat(31))) {
                assertFalse(value, h.c.submit(mapOf(key to value), "Update"))
            }
        }
        assertTrue(h.storage.data.isEmpty())
        assertTrue(h.backend.calls.none { it.method == "POST" })
        assertTrue(h.c.submit(mapOf("phone" to "1".repeat(30), "emergencyContactPhone" to "+65 (123).456-78"), "Update"))
        h.idle()
    } }

    private class Memory : PrivatePreferences {
        val data = mutableMapOf<String,String>(); var fail = false; var failRead = false
        override fun get(name: String): String? { if (failRead) error("corrupted"); return data[name] }
        override fun putDurable(name: String, value: String?) { if (fail) error("storage"); if (value == null) data.remove(name) else data[name] = value }
    }
    private class Backend : Dispatcher() {
        val calls = CopyOnWriteArrayList<RecordedRequest>()
        var postStatus = 200; var delay = 0L; var person = "person"; var currentPerson = "person"; var empty = false
        override fun dispatch(request: RecordedRequest): MockResponse {
            calls += request
            val body = if (request.method == "POST") """{"code":0,"data":{"id":"request"}}""" else when (request.requestUrl!!.queryParameter("scope")) {
                "current" -> """{"code":0,"data":{"companyId":"company","personId":"$currentPerson","personVersion":1,"phone":"111","homeCountryAddress":"","singaporeAddress":"","emergencyContactName":"","emergencyContactRelationship":"","emergencyContactPhone":""}}"""
                else -> if (empty) """{"code":0,"data":{"items":[],"nextCursor":null}}""" else """{"code":0,"data":{"items":[{"id":"request","companyId":"company","personId":"$person","applicantId":"user","beforeJson":"{\"phone\":\"111\"}","changesJson":"{\"phone\":\"222\"}","reason":"Moved","status":"pending","version":1,"createdAt":1}],"nextCursor":null}}"""
            }
            return MockResponse().setResponseCode(if (request.method == "POST") postStatus else 200).setBody(if (request.method == "POST" && postStatus != 200) """{"code":-1,"message":"private error"}""" else body).setBodyDelay(delay, TimeUnit.MILLISECONDS)
        }
    }
    private class Harness(scope: CoroutineScope, server: MockWebServer, val backend: Backend) {
        var boot = Bootstrap(User("user"), company = Company("company", "Synthetic"), membership = Membership("member", "employee", "person"), permissions = listOf("self.read"))
        val storage = Memory(); var expired = 0
        val api = WorkPassApi("http://127.0.0.1:${server.port}/", CookieJar.NO_COOKIES)
        val c = ContactController(scope, { api }, { boot }, storage) { expired++ }
        suspend fun idle() { withTimeout(8000) { while(c.state.value?.loading == true) delay(5) } }
    }
    private suspend fun test(scope: CoroutineScope, block: suspend (Harness) -> Unit) = MockWebServer().use { server ->
        val backend = Backend(); server.dispatcher = backend; server.start(InetAddress.getByName("127.0.0.1"), 0)
        val h = Harness(scope, server, backend); try { block(h) } finally { h.c.clear() }
    }
    @Test fun cancellationRetriesIdenticalFrozenCommandAfterUncertainResponseAndRestart() = runBlocking { test(this) { h ->
        h.c.open(); h.idle(); val row = h.c.state.value!!.items.single()
        h.backend.postStatus = 503; h.c.cancel(row, "Changed plans"); h.idle()
        assertNotNull(h.c.state.value!!.pending); assertEquals(1, h.storage.data.size)
        val first = h.backend.calls.last { it.method == "POST" }.body.readUtf8()
        h.c.clear(); h.backend.postStatus = 200; h.c.open(); h.idle()
        assertNotNull(h.c.state.value!!.pending); h.c.retry(); h.idle()
        val second = h.backend.calls.last { it.method == "POST" }.body.readUtf8()
        assertEquals(first, second); assertNull(h.c.state.value!!.pending); assertTrue(h.storage.data.isEmpty())
    } }
    @Test fun identityChangeAndForeignRowsNeverExposeContactHistory() = runBlocking { test(this) { h ->
        h.backend.person = "foreign"; h.c.open(); h.idle(); assertNull(h.c.state.value!!.profile); assertTrue(h.c.state.value!!.items.isEmpty())
        h.backend.person = "person"; h.backend.delay = 100; h.c.refresh(); delay(30)
        h.boot = h.boot.copy(company = Company("other", "Other")); delay(350)
        assertNull(h.c.state.value)
    } }
    @Test fun mismatchedCurrentProfileCannotBeSubmitted() = runBlocking { test(this) { h ->
        h.backend.currentPerson = "replacement"; h.backend.empty = true; h.c.open(); h.idle()
        assertNull(h.c.state.value!!.profile)
        h.c.submit(mapOf("phone" to "222222"), "Synthetic")
        assertTrue(h.backend.calls.none { it.method == "POST" })
    } }
    @Test fun storageFailurePreventsNetworkMutation() = runBlocking { test(this) { h ->
        h.c.open(); h.idle(); h.storage.fail = true; assertFalse(h.c.cancel(h.c.state.value!!.items.single(), "Changed plans"))
        assertEquals("storage", h.c.state.value!!.error); assertTrue(h.backend.calls.none { it.method == "POST" })
        h.storage.fail = false
        assertTrue(h.c.cancel(h.c.state.value!!.items.single(), "Changed plans")); h.idle()
        assertEquals(1, h.backend.calls.count { it.method == "POST" })
    } }
    @Test fun submissionStorageFailureCanBeRetriedWithoutSendingEarly() = runBlocking { test(this) { h ->
        h.backend.empty = true; h.c.open(); h.idle(); h.storage.fail = true
        assertFalse(h.c.submit(mapOf("phone" to "222222"), "Synthetic"))
        assertEquals("storage", h.c.state.value!!.error)
        assertTrue(h.backend.calls.none { it.method == "POST" })
        h.storage.fail = false
        assertTrue(h.c.submit(mapOf("phone" to "222222"), "Synthetic")); h.idle()
        assertEquals(1, h.backend.calls.count { it.method == "POST" })
    } }
    @Test fun submissionSendsOnlyChangedAllowedFieldsAndVersion() = runBlocking { test(this) { h ->
        h.backend.empty = true; h.c.open(); h.idle()
        h.c.submit(mapOf("phone" to " 222222 "), " Changed "); h.idle()
        val request = kotlinx.serialization.json.Json.parseToJsonElement(h.backend.calls.last { it.method == "POST" }.body.readUtf8()).jsonObject
        val data = request["data"]!!.jsonObject
        assertEquals("submit", request["action"]!!.jsonPrimitive.content)
        assertEquals("1", data["personVersion"]!!.jsonPrimitive.content)
        assertEquals("person", data["expectedPersonId"]!!.jsonPrimitive.content)
        assertEquals("222222", data["changes"]!!.jsonObject["phone"]!!.jsonPrimitive.content)
        assertEquals(setOf("phone"), data["changes"]!!.jsonObject.keys)
        assertNull(h.c.state.value!!.pending)
    } }
    @Test fun corruptedPendingRecordStopsNewCommands() = runBlocking { test(this) { h ->
        h.storage.failRead = true; h.c.open()
        assertEquals("storage", h.c.state.value!!.error)
        h.c.refresh()
        h.c.submit(mapOf("phone" to "222222"), "Synthetic")
        assertTrue(h.backend.calls.isEmpty())
    } }
    @Test fun clearingAContactFieldIsSentExplicitly() = runBlocking { test(this) { h ->
        h.backend.empty = true; h.c.open(); h.idle()
        h.c.submit(mapOf("phone" to ""), "Outdated"); h.idle()
        val request = Json.parseToJsonElement(h.backend.calls.last { it.method == "POST" }.body.readUtf8()).jsonObject
        assertEquals("", request["data"]!!.jsonObject["changes"]!!.jsonObject["phone"]!!.jsonPrimitive.content)
    } }
    @Test fun notificationTargetsExactRequestAndCanReturnToHistory() = runBlocking { test(this) { h ->
        h.c.open("request"); h.idle()
        assertEquals("request", h.c.state.value!!.focusedId)
        assertEquals("request", h.c.state.value!!.items.single().id)
        assertEquals("request", h.backend.calls.last { it.requestUrl?.queryParameter("scope") == "mine" }.requestUrl!!.queryParameter("id"))
        h.c.showAll(); h.idle()
        assertNull(h.c.state.value!!.focusedId)
        assertNull(h.backend.calls.last { it.requestUrl?.queryParameter("scope") == "mine" }.requestUrl!!.queryParameter("id"))
        h.c.open("different"); h.idle()
        assertNull(h.c.state.value!!.profile); assertTrue(h.c.state.value!!.items.isEmpty())
    } }
}
