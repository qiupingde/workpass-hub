package com.workpasshub.android

import com.workpasshub.android.data.*
import com.workpasshub.android.ui.ConflictController
import com.workpasshub.android.ui.ConflictViewState
import kotlinx.coroutines.*
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import okhttp3.CookieJar
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.*
import org.junit.Test
import java.util.concurrent.TimeUnit

class ConflictContractTest {
    private val json = Json { ignoreUnknownKeys = true }
    private val source = """{"recordType":"leave","id":"leave-a","personId":"p","status":"pending","version":2,"startOn":"2026-11-09","endOn":"2026-11-09","canOpenRecord":true,"detailScope":"review"}"""
    private fun target(open: Boolean = true) = """{"recordType":"timesheet","id":"time-a","personId":"p","status":"approved","version":3,"startOn":"2026-11-09","endOn":"2026-11-09","canOpenRecord":$open,"intervals":[{"date":"2026-11-09","startMinute":540,"endMinute":1020}]}"""
    private fun page(open: Boolean = true) = """{"code":0,"data":{"source":$source,"items":[${target(open)}],"total":1,"page":1,"pageSize":20,"pages":1,"checkedAt":10}}"""
    private val time = """{"code":0,"data":{"items":[{"id":"time-a","personId":"p","siteId":"s","date":"2026-11-09","status":"approved","version":3,"canVoid":true}],"total":1}}"""
    private fun server() = MockWebServer().apply { start(java.net.InetAddress.getByName("127.0.0.1"), 0) }
    private fun MockWebServer.api() = WorkPassApi("http://127.0.0.1:$port/", CookieJar.NO_COOKIES)

    @Test fun summaryDoesNotRetainReasonsOrSensitiveOptionalFields() {
        val record = json.decodeFromString<ConflictRecord>(target(false).dropLast(1) + """, "reason":"private", "leaveType":"sick", "normalMinutes":480}""")
        assertFalse(record.mayOpen)
        val encoded = json.encodeToString(record)
        assertFalse(encoded.contains("private")); assertFalse(encoded.contains("leaveType")); assertFalse(encoded.contains("normalMinutes"))
        assertEquals(540, record.intervals.single().startMinute)
    }
    @Test fun unknownTypeOrScopeNeverCreatesAnOpenLink() {
        val row = json.decodeFromString<ConflictRecord>(source)
        assertTrue(row.mayOpen)
        assertFalse(row.copy(detailScope = null).mayOpen)
        assertFalse(row.copy(detailScope = "all").mayOpen)
        assertFalse(row.copy(recordType = "https://example.invalid").mayOpen)
        assertFalse(row.copy(canOpenRecord = false).mayOpen)
    }
    @Test fun queryUsesServerPaginationAndCompanySourceIdentity() = runBlocking {
        server().use { server ->
            server.enqueue(MockResponse().setBody(page()))
            server.api().conflicts("company-a", "leave", "leave-a", 3)
            val url = server.takeRequest().requestUrl!!
            assertEquals("/api/hr/leave-management", url.encodedPath)
            assertEquals("conflicts", url.queryParameter("view")); assertEquals("company-a", url.queryParameter("companyId"))
            assertEquals("3", url.queryParameter("page")); assertEquals("20", url.queryParameter("pageSize"))
            assertEquals("leave", url.queryParameter("sourceType")); assertEquals("leave-a", url.queryParameter("sourceId"))
        }
    }
    @Test fun exactTimeReadHasNoImplicitMonthAndRejectsUnrelatedResult() = runBlocking {
        server().use { server ->
            server.enqueue(MockResponse().setBody(time))
            val api = server.api()
            assertEquals("time-a", api.conflictTimesheet("company-a", "time-a")?.id)
            val url = server.takeRequest().requestUrl!!
            assertEquals("time-a", url.queryParameter("id")); assertNull(url.queryParameter("month"))
            assertEquals("company-a", url.queryParameter("companyId"))
            server.enqueue(MockResponse().setBody(time))
            assertNull(api.conflictTimesheet("company-a", "another-id"))
        }
    }
    @Test fun exactLeaveReadUsesServerAuthorizedScopeAndDoesNotFallbackOn403() = runBlocking {
        server().use { server ->
            server.enqueue(MockResponse().setResponseCode(403).setBody("""{"message":"Denied"}"""))
            try { server.api().conflictLeave("company-a", "review", "leave-a"); fail("Expected denied") }
            catch (error: ApiException) { assertEquals(403, error.status) }
            val url = server.takeRequest().requestUrl!!
            assertEquals("/api/hr/mobile/leave", url.encodedPath)
            assertEquals("review", url.queryParameter("scope")); assertEquals("leave-a", url.queryParameter("id"))
            assertEquals(1, server.requestCount)
        }
    }
    @Test fun summaryOnlyCannotTriggerDetailOrMutationRequests() = runBlocking {
        server().use { server ->
            server.enqueue(MockResponse().setBody(page(false)))
            var state: ConflictViewState? = null
            var task: Job? = null
            val controller = ConflictController({ server.api() }, { "company-a" }, { block -> launch { block() }.also { task = it } }, { state = it })
            controller.open("leave", "leave-a"); task!!.join()
            controller.openRecord(state!!.result!!.items.single()); controller.decide("void", "Not permitted")
            assertNull(state!!.detail); assertEquals(1, server.requestCount)
        }
    }
    @Test fun revokedDetailClearsPreviouslyVisibleRecord() = runBlocking {
        server().use { server ->
            listOf(page(), time).forEach { server.enqueue(MockResponse().setBody(it)) }
            server.enqueue(MockResponse().setResponseCode(403).setBody("""{"message":"Denied"}"""))
            var state: ConflictViewState? = null; var task: Job? = null
            val controller = ConflictController({ server.api() }, { "company-a" }, { block -> launch { block() }.also { task = it } }, { state = it })
            controller.open("leave", "leave-a"); task!!.join()
            val record = state!!.result!!.items.single()
            controller.openRecord(record); task!!.join(); assertNotNull(state!!.time)
            controller.openRecord(record); assertNull(state!!.time); task!!.join()
            assertTrue(state!!.unavailable); assertNull(state!!.time)
        }
    }
    @Test fun companyOrSessionClearCancelsLateDetails() = runBlocking {
        server().use { server ->
            server.enqueue(MockResponse().setBody(page()).setBodyDelay(100, TimeUnit.MILLISECONDS))
            var state: ConflictViewState? = null; var task: Job? = null
            val controller = ConflictController({ server.api() }, { "company-a" }, { block -> launch { block() }.also { task = it } }, { state = it })
            controller.open("leave", "leave-a"); yield(); controller.clear(); task!!.join()
            assertNull(state)
        }
    }
    @Test fun missingActionCapabilitiesDefaultClosed() {
        val row = json.decodeFromString<Timesheet>("""{"id":"x","personId":"p","siteId":"s","date":"2026-11-09","status":"approved"}""")
        assertFalse(row.canVoid); assertFalse(row.canApprove); assertFalse(row.canReject); assertFalse(row.canEdit); assertFalse(row.canSubmit)
    }
    @Test fun commandRevocationClearsSensitiveDetailsAndPreventsRetry() = runBlocking {
        server().use { server ->
            listOf(page(), time).forEach { server.enqueue(MockResponse().setBody(it)) }
            server.enqueue(MockResponse().setResponseCode(403).setBody("""{"message":"Permission revoked"}"""))
            var state: ConflictViewState? = null; var task: Job? = null; var error: ApiException? = null
            val controller = ConflictController({ server.api() }, { "company-a" }, { block -> launch { try { block() } catch (failure: ApiException) { error = failure } }.also { task = it } }, { state = it })
            controller.open("leave", "leave-a"); task!!.join()
            controller.openRecord(state!!.result!!.items.single()); task!!.join()
            controller.decide("void", "Correction"); task!!.join()
            assertEquals(403, error?.status); assertNull(state!!.time); assertNull(state!!.leave); assertTrue(state!!.unavailable)
            controller.decide("void", "Retry after revocation")
            assertEquals(3, server.requestCount)
        }
    }
    @Test fun versionConflictReadsLatestExactRecordBeforeAnotherDecision() = runBlocking {
        server().use { server ->
            listOf(page(), time).forEach { server.enqueue(MockResponse().setBody(it)) }
            server.enqueue(MockResponse().setResponseCode(409).setBody("""{"message":"Version changed"}"""))
            server.enqueue(MockResponse().setBody(time.replace("\"version\":3", "\"version\":4").replace("\"canVoid\":true", "\"canVoid\":false")))
            var state: ConflictViewState? = null; var task: Job? = null; var error: ApiException? = null
            val controller = ConflictController({ server.api() }, { "company-a" }, { block -> launch { try { block() } catch (failure: ApiException) { error = failure } }.also { task = it } }, { state = it })
            controller.open("leave", "leave-a"); task!!.join()
            controller.openRecord(state!!.result!!.items.single()); task!!.join()
            controller.decide("void", "Correction"); task!!.join()
            assertEquals(409, error?.status); assertEquals(4, state!!.time?.version); assertFalse(state!!.time!!.canVoid)
            assertEquals(4, server.requestCount)
        }
    }
    @Test fun shrinkingLastPageIsCorrectedOnceInsteadOfShowingNoConflicts() = runBlocking {
        server().use { server ->
            server.enqueue(MockResponse().setBody("""{"code":0,"data":{"source":$source,"items":[],"total":20,"page":2,"pageSize":20,"pages":1,"checkedAt":10}}"""))
            server.enqueue(MockResponse().setBody(page()))
            var state: ConflictViewState? = null; var task: Job? = null
            val controller = ConflictController({ server.api() }, { "company-a" }, { block -> launch { block() }.also { task = it } }, { state = it })
            // Set the source synchronously, then replace its initial request before it can start.
            controller.open("leave", "leave-a"); controller.refresh(2); task!!.join()
            assertEquals("2", server.takeRequest().requestUrl!!.queryParameter("page"))
            assertEquals("1", server.takeRequest().requestUrl!!.queryParameter("page"))
            assertEquals(1, state!!.page); assertEquals("time-a", state!!.result!!.items.single().id)
            assertEquals(2, server.requestCount)
        }
    }
}
