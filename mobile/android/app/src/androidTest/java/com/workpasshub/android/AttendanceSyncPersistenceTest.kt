package com.workpasshub.android

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.workpasshub.android.data.*
import com.workpasshub.android.data.attendance.*
import com.workpasshub.android.sync.AttendanceRuntime
import kotlinx.coroutines.*
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.*
import okhttp3.mockwebserver.*
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.util.UUID
import java.util.concurrent.CopyOnWriteArrayList

/** Real SQLite / Keystore / cancellable HTTP, with only an in-process loopback test service. */
@RunWith(AndroidJUnit4::class)
class AttendanceSyncPersistenceTest {
    private class Fixture : AutoCloseable {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val name = "qa-attendance-${UUID.randomUUID()}"
        val store = SessionStore(context, name)
        val server = MockWebServer()
        val writes = CopyOnWriteArrayList<JsonObject>()
        var person = "isolated-person"
        var status = 200
        var disposition = "accepted"
        var hang = false
        val received = CompletableDeferred<Unit>()
        val boot get() = Bootstrap(User("isolated-user", "Learning user"), listOf(Company("isolated-company", "Learning company")), Company("isolated-company", "Learning company"), Membership("member", "employee", person), profile = Person(person, "Learning person"))
        val config get() = AttendanceConfiguration(personId = person, canRead = true, canRecordOwn = true, manualEnabled = true, offlineEnabled = true, serverNow = 10000)
        lateinit var api: WorkPassApi
        lateinit var runtime: AttendanceRuntime
        val address get() = "http://127.0.0.1:${server.port}/"
        init {
            server.dispatcher = object : Dispatcher() {
                override fun dispatch(request: RecordedRequest): MockResponse {
                    if (request.path!!.startsWith("/api/auth/")) return MockResponse().setHeader("Set-Cookie", "isolated_session=local-only; Path=/; Max-Age=3600").setBody("{}")
                    if (request.path!!.startsWith("/api/hr/mobile")) return MockResponse().setResponseCode(status).setBody(if (status == 200) envelope(attendanceJson.encodeToJsonElement(boot)) else """{"code":-1,"message":"Expired"}""")
                    if (request.method == "GET") return MockResponse().setBody(envelope(attendanceJson.encodeToJsonElement(config)))
                    val body = attendanceJson.parseToJsonElement(request.body.readUtf8()).jsonObject
                    writes.add(body); received.complete(Unit)
                    if (hang) return MockResponse().setSocketPolicy(SocketPolicy.NO_RESPONSE)
                    val action = body.getValue("action").jsonPrimitive.content
                    val input = body.getValue("data").jsonObject
                    val rows = if (action == "event.record") listOf(input) else input.getValue("events").jsonArray.map { it.jsonObject }
                    val receipts = rows.map { event -> attendanceJson.encodeToJsonElement(AttendanceReceipt(event.getValue("clientEventId").jsonPrimitive.content, "server-" + event.getValue("clientEventId").jsonPrimitive.content, 9000, disposition, if (disposition == "review_required") listOf("stale_live_capture") else emptyList())) }
                    val data = buildJsonObject { put(if (action == "event.record") "receipt" else "items", if (action == "event.record") receipts.single() else JsonArray(receipts)); put("openClock", JsonNull) }
                    return MockResponse().setBody(envelope(data))
                }
            }
            server.start(java.net.InetAddress.getByName("127.0.0.1"), 0)
            api = WorkPassApi(store, address, true)
            runBlocking { api.signIn("local@invalid.test", "isolated-fixture") }
            store.putDurable("server", address)
            runtime = freshRuntime(); runtime.bind(boot, api); runtime.update(config)
        }
        fun freshRuntime() = AttendanceRuntime(context, store, AttendanceOutbox(context, name = "$name.db"), autoSchedule = false)
        fun event(kind: String = "clock_in", session: String = "isolated-session-123") = AttendanceEventInput(UUID.randomUUID().toString(), session, "isolated-person", kind, "isolated-site", 1000, AttendanceDevice("isolated-installation"), AttendanceLocation("denied"))
        fun envelope(value: JsonElement) = buildJsonObject { put("code", 0); put("data", value) }.toString()
        override fun close() { runtime.coordinator.pause(); runtime.outbox.close(); server.shutdown(); context.deleteDatabase("$name.db"); context.deleteSharedPreferences(name) }
    }
    @Test fun serverRejectionIsDurableReceiptNotOptimisticAcceptedClock() = runBlocking {
        Fixture().use { f ->
            f.disposition = "rejected"
            val event = f.event(); f.runtime.enqueue(event, true)
            assertTrue(f.runtime.drain(f.runtime.coordinator.current()!!.identity.scopeKey))
            val row = f.runtime.outbox.list(f.runtime.coordinator.current()!!.identity).single()
            assertEquals(OutboxState.RECEIVED, row.state); assertEquals("rejected", row.receiptValue()!!.disposition)
            assertNull(f.runtime.activeContext.value!!.configuration!!.openClock)
            assertTrue(f.runtime.drain(f.runtime.coordinator.current()!!.identity.scopeKey)); assertEquals(1, f.writes.size)
        }
    }
    @Test fun noResponseThenReopenResendsSameLiveIdTimeAndAction() = runBlocking {
        Fixture().use { f ->
            f.hang = true
            val event = f.event(); f.runtime.enqueue(event, false)
            val identity = f.runtime.coordinator.current()!!.identity
            val task = launch { f.runtime.drain(identity.scopeKey) }
            withTimeout(10000) { f.received.await() }; task.cancelAndJoin()
            assertEquals(OutboxState.SENDING, f.runtime.outbox.list(identity).single().state)
            f.runtime.coordinator.pause(); f.runtime.outbox.close()
            f.runtime = f.freshRuntime(); assertNotNull(f.runtime.restore(f.address))
            f.hang = false; f.disposition = "review_required"
            assertTrue(f.runtime.drain(identity.scopeKey))
            assertEquals(2, f.writes.size); assertEquals(f.writes[0], f.writes[1])
            assertEquals("event.record", f.writes[1].getValue("action").jsonPrimitive.content)
            val row = f.runtime.outbox.list(identity).single()
            assertEquals(1000L, row.input().deviceCapturedAt); assertEquals(event.clientEventId, row.input().clientEventId)
            assertEquals("review_required", row.receiptValue()!!.disposition)
        }
    }
    @Test fun changedBindingNeverUploadsOldEvidenceAsTheNewEmployee() = runBlocking {
        Fixture().use { f ->
            f.runtime.enqueue(f.event(), true)
            val old = f.runtime.coordinator.current()!!.identity
            f.person = "new-person"
            assertTrue(f.runtime.drain(old.scopeKey)); assertTrue(f.writes.isEmpty())
            assertEquals(OutboxState.BLOCKED, f.runtime.outbox.list(old).single().state)
            assertEquals("identity_changed", f.runtime.outbox.list(old).single().errorCode)
            f.runtime.bind(f.boot, f.api)
            assertTrue(f.runtime.outbox.list(f.runtime.coordinator.current()!!.identity).isEmpty())
            assertTrue(f.runtime.drain(old.scopeKey)); assertTrue(f.writes.isEmpty())
        }
    }
    @Test fun logoutRemovesOfflineStartupIdentityButRetainsEncryptedOriginalEvidence() = runBlocking {
        Fixture().use { f ->
            f.runtime.enqueue(f.event(), true)
            val old = f.runtime.coordinator.current()!!.identity
            f.runtime.pause()
            assertNull(f.runtime.cache.read(f.address)); assertNull(f.runtime.restore(f.address))
            assertTrue(f.runtime.drain(old.scopeKey)); assertTrue(f.writes.isEmpty())
            assertEquals(1, f.runtime.outbox.list(old).size)
        }
    }
    @Test fun unauthorizedUploadWaitsForTheSameIdentityLogin() = runBlocking {
        Fixture().use { f ->
            f.runtime.enqueue(f.event(), true)
            val identity = f.runtime.coordinator.current()!!.identity
            f.status = 401
            assertTrue(f.runtime.drain(identity.scopeKey)); assertTrue(f.writes.isEmpty())
            assertEquals(OutboxState.AUTH_REQUIRED, f.runtime.outbox.list(identity).single().state)
            f.status = 200; f.runtime.bind(f.boot, f.api)
            assertTrue(f.runtime.drain(identity.scopeKey)); assertEquals(1, f.writes.size)
            assertEquals(OutboxState.RECEIVED, f.runtime.outbox.list(identity).single().state)
        }
    }
    @Test fun offlineGroupRetainsAllFourOriginalActionsAndUsesSyncOnly() = runBlocking {
        Fixture().use { f ->
            val events = listOf("clock_in", "break_start", "break_end", "clock_out").mapIndexed { i, kind -> f.event(kind).copy(deviceCapturedAt = 1000L + i * 60000) }
            events.forEach { f.runtime.enqueue(it, true) }
            val identity = f.runtime.coordinator.current()!!.identity
            assertTrue(f.runtime.drain(identity.scopeKey))
            val body = f.writes.single(); assertEquals("event.sync", body.getValue("action").jsonPrimitive.content)
            assertEquals(events.map { it.fields() }, body.getValue("data").jsonObject.getValue("events").jsonArray)
            assertEquals(4, f.runtime.outbox.list(identity).count { it.state == OutboxState.RECEIVED })
        }
    }
}
