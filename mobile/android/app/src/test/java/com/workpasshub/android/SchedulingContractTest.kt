package com.workpasshub.android

import com.workpasshub.android.data.*
import com.workpasshub.android.ui.*
import kotlinx.coroutines.*
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.*
import okhttp3.CookieJar
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.*
import org.junit.Test
import java.util.concurrent.TimeUnit

class SchedulingContractTest {
    private val json = Json { ignoreUnknownKeys = true }
    private val month = singaporeMonth()
    private val date = "$month-03"
    private fun config(team: Boolean = false, person: String? = "p") = """{"code":0,"data":{"canManage":false,"canReadTeam":$team,"personId":${person?.let { "\"$it\"" } ?: "null"},"timezone":"Asia/Singapore","calendar":{"version":3,"configured":true}}}"""
    private fun monthData(status: String = "scheduled", person: String = "p", value: String = month) = """{"code":0,"data":{"month":"$value","personId":"$person","personName":"Learning employee","timezone":"Asia/Singapore","calendarVersion":3,"days":[{"businessDate":"$value-03","status":"$status","shiftRevision":1,"assignmentVersion":2,"rule":{"weekday":2,"dayType":"work","startMinute":1320,"endMinute":1800,"breaks":[{"startMinute":1410,"endMinute":1440}]},"calendar":{"date":"$value-03"}}]}}"""
    private fun preview() = """{"personId":"p","personName":"Learning employee","businessDate":"$date","timezone":"Asia/Singapore","status":"blocked","measurementBasis":"local_clock_minutes","source":{"kind":"manual_simulation","calendarVersion":3},"blockers":["missing_observations"],"canSaveSnapshot":true}"""
    private fun buckets(early: Int) = """{"normalMinutes":480,"earlyOvertimeMinutes":$early,"lateOvertimeMinutes":0,"restDayMinutes":0,"publicHolidayMinutes":0,"nonWorkingDayMinutes":0,"unconfirmedEarlyMinutes":0,"unconfirmedLateMinutes":0,"breakMinutes":60,"leaveOverlapMinutes":0,"lateArrivalMinutes":0,"earlyDepartureMinutes":0}"""
    private fun server() = MockWebServer().apply { start(java.net.InetAddress.getByName("127.0.0.1"), 0) }
    private fun MockWebServer.api() = WorkPassApi("http://127.0.0.1:$port/", CookieJar.NO_COOKIES)
    private class Harness(scope: CoroutineScope, api: WorkPassApi) {
        var state: ScheduleViewState? = null; var job: Job? = null; var error: Throwable? = null; var company = "company-a"
        val controller = ScheduleController({ api }, { company }, { block -> scope.launch { try { block() } catch (failure: Throwable) { if (failure !is CancellationException) error = failure } }.also { job = it } }, { state = it })
        suspend fun join() = job!!.join()
    }
    @Test fun overnightClockMinutesIncludeTheirActualDatesAndBoundary() {
        assertEquals("2026-11-17 00:00", scheduleMoment("2026-11-16", 1440))
        assertEquals("2026-11-17 06:00", scheduleMoment("2026-11-16", 1800))
        assertEquals("2026-11-18 00:00", scheduleMoment("2026-11-16", 2880))
    }
    @Test fun simulationValidationPreservesUnionInputsAndAllowsEmptyObservation() {
        val empty = ScheduleDraft("p", date)
        assertNull(empty.validationError())
        assertNull(empty.copy(observed = listOf(ScheduleInterval(0, 2880), ScheduleInterval(540, 600)), actualBreaks = listOf(ScheduleInterval(570, 580), ScheduleInterval(575, 590))).validationError())
        assertEquals("schedule_invalid_interval", empty.copy(observed = listOf(ScheduleInterval(2880, 2881))).validationError())
        assertEquals("schedule_invalid_interval", empty.copy(actualBreaks = listOf(ScheduleInterval(700, 700))).validationError())
        assertEquals("schedule_interval_limit", empty.copy(observed = List(17) { ScheduleInterval(1, 2) }).validationError())
        assertEquals("schedule_invalid_input", empty.copy(businessDate = "2026-02-30").validationError())
    }
    @Test fun authoritativeRoundedAndRawValuesAreNotRecomputedOrClamped() {
        val body = preview().dropLast(1) + """, "rawBuckets":${buckets(1)},"buckets":${buckets(15)},"roundingDeltaMinutes":14,"plannedMinutes":480,"expectedMinutes":360}"""
        val value = json.decodeFromString<SchedulePreview>(body)
        assertEquals(1, value.rawBuckets!!.earlyOvertimeMinutes); assertEquals(15, value.buckets!!.earlyOvertimeMinutes)
        assertEquals(14, value.roundingDeltaMinutes); assertEquals(360, value.expectedMinutes); assertEquals(480, value.plannedMinutes)
        assertFalse(json.encodeToString(value).contains("canSaveSnapshot"))
        assertEquals(-2, json.decodeFromString<SchedulePreview>(body.replace("\"roundingDeltaMinutes\":14", "\"roundingDeltaMinutes\":-2")).roundingDeltaMinutes)
    }
    @Test fun missingMeasurementsStayNullAndPrivateLeaveMetadataIsNotRetained() {
        val value = json.decodeFromString<SchedulePreview>(preview())
        assertNull(value.rawBuckets); assertNull(value.buckets); assertNull(value.observedMinutes); assertNull(value.roundingDeltaMinutes)
        val leave = json.decodeFromString<ScheduleLeaveInterval>("""{"id":"l","version":1,"date":"$date","startMinute":540,"endMinute":600,"reason":"private medical detail","policyName":"private policy"}""")
        assertFalse(json.encodeToString(leave).contains("private"))
    }
    @Test fun pagedTeamQueryCarriesCompanyMonthAndSearch() = runBlocking {
        server().use { server ->
            server.enqueue(MockResponse().setBody("""{"code":0,"data":{"items":[],"total":0}}"""))
            server.api().schedulePeople("company-a", "2026-11", "Learning & one", 2)
            val url = server.takeRequest().requestUrl!!
            assertEquals("/api/hr/scheduling", url.encodedPath); assertEquals("people", url.queryParameter("view"))
            assertEquals("company-a", url.queryParameter("companyId")); assertEquals("2026-11", url.queryParameter("month"))
            assertEquals("Learning & one", url.queryParameter("search")); assertEquals("2", url.queryParameter("page")); assertEquals("20", url.queryParameter("pageSize"))
        }
    }
    @Test fun previewPostOnlySendsManualInputsAndCannotSaveASnapshot() = runBlocking {
        server().use { server ->
            server.enqueue(MockResponse().setBody("""{"code":0,"data":${preview()}}"""))
            server.api().schedulePreview("company-a", ScheduleDraft("p", date, listOf(ScheduleInterval(524, 1096)), earlyOvertimeConfirmed = true))
            val request = server.takeRequest(); val body = json.parseToJsonElement(request.body.readUtf8()).jsonObject
            assertEquals("POST", request.method); assertEquals("preview", body["action"]!!.jsonPrimitive.content)
            assertEquals(setOf("companyId", "action", "data"), body.keys)
            assertEquals(setOf("personId", "businessDate", "observed", "actualBreaks", "earlyOvertimeConfirmed", "lateOvertimeConfirmed"), body["data"]!!.jsonObject.keys)
            assertEquals(524, body["data"]!!.jsonObject["observed"]!!.jsonArray.single().jsonObject["startMinute"]!!.jsonPrimitive.int)
        }
    }
    @Test fun ownCapabilityCannotRequestTeamAndSimulationStartsWithoutAttendance() = runBlocking {
        server().use { server ->
            listOf(config(), monthData()).forEach { server.enqueue(MockResponse().setBody(it)) }
            val h = Harness(this, server.api()); h.controller.open(); h.join(); h.controller.selectScope(ScheduleScope.TEAM); h.controller.searchPeople("someone"); h.controller.selectPerson("other")
            assertEquals(2, server.requestCount); assertEquals(ScheduleScope.MINE, h.state!!.scope)
            h.controller.selectDate(date); h.controller.openSimulation()
            assertTrue(h.state!!.draft!!.observed.isEmpty()); assertFalse(h.state!!.draft!!.earlyOvertimeConfirmed)
        }
    }
    @Test fun teamRequiresExplicitAuthorizedSelectionAndDoesNotInventUnreturnedScope() = runBlocking {
        server().use { server ->
            server.enqueue(MockResponse().setBody(config(true, null)))
            server.enqueue(MockResponse().setBody("""{"code":0,"data":{"items":[{"id":"p","name":"Learning employee","personCode":"QA"}],"total":1}}"""))
            server.enqueue(MockResponse().setBody(monthData("outside_scope")))
            val h = Harness(this, server.api()); h.controller.open(); h.join()
            assertNull(h.state!!.personId); assertNull(h.state!!.monthData)
            h.controller.selectPerson("unknown"); assertEquals(2, server.requestCount)
            h.controller.selectPerson("p"); h.join(); h.controller.selectDate(date); h.controller.openSimulation()
            assertEquals("outside_scope", h.state!!.selectedDay!!.status); assertNull(h.state!!.draft)
        }
    }
    @Test fun previewRevocationRemovesAllOldDetailsAndPreventsRepeat() = runBlocking {
        server().use { server ->
            listOf(config(), monthData()).forEach { server.enqueue(MockResponse().setBody(it)) }
            server.enqueue(MockResponse().setResponseCode(403).setBody("""{"message":"Revoked"}"""))
            val h = Harness(this, server.api()); h.controller.open(); h.join(); h.controller.selectDate(date); h.controller.openSimulation(); h.controller.calculate(); h.join()
            assertEquals(403, (h.error as ApiException).status); assertTrue(h.state!!.unavailable)
            assertNull(h.state!!.monthData); assertNull(h.state!!.configuration); assertNull(h.state!!.draft); assertNull(h.state!!.preview)
            h.controller.calculate(); assertEquals(3, server.requestCount)
        }
    }
    @Test fun staleCompanyResponseCannotRestorePreviousData() = runBlocking {
        server().use { server ->
            server.enqueue(MockResponse().setBody(config()).setBodyDelay(100, TimeUnit.MILLISECONDS))
            val h = Harness(this, server.api()); h.controller.open(); yield(); h.company = "company-b"; h.controller.clear(); h.join(); assertNull(h.state)
        }
    }
    @Test fun alteredInputClearsResultAndLatePreviewCannotRestoreIt() = runBlocking {
        server().use { server ->
            listOf(config(), monthData()).forEach { server.enqueue(MockResponse().setBody(it)) }
            server.enqueue(MockResponse().setBody("""{"code":0,"data":${preview()}}""").setBodyDelay(100, TimeUnit.MILLISECONDS))
            val h = Harness(this, server.api()); h.controller.open(); h.join(); h.controller.selectDate(date); h.controller.openSimulation(); h.controller.calculate(); yield()
            h.controller.updateDraft(h.state!!.draft!!.copy(observed = listOf(ScheduleInterval(540, 600)))); h.join()
            assertNull(h.state!!.preview); assertEquals(540, h.state!!.draft!!.observed.single().startMinute)
        }
    }
    @Test fun mismatchedPersonResponseIsRejectedWithoutDisplayingIt() = runBlocking {
        server().use { server ->
            listOf(config(), monthData(person = "another-person")).forEach { server.enqueue(MockResponse().setBody(it)) }
            val h = Harness(this, server.api()); h.controller.open(); h.join()
            assertEquals("invalid_response", h.error?.message); assertNull(h.state!!.monthData)
        }
    }
    @Test fun unavailableRefreshClearsOldMonthAndSuccessfulRetryRecovers() = runBlocking {
        server().use { server ->
            listOf(config(), monthData()).forEach { server.enqueue(MockResponse().setBody(it)) }
            server.enqueue(MockResponse().setResponseCode(503).setBody("""{"message":"Temporarily unavailable"}"""))
            listOf(config(), monthData()).forEach { server.enqueue(MockResponse().setBody(it)) }
            val h = Harness(this, server.api()); h.controller.open(); h.join(); assertNotNull(h.state!!.monthData)
            h.controller.refresh(); assertNull(h.state!!.monthData); h.join()
            assertEquals(503, (h.error as ApiException).status); assertNull(h.state!!.monthData)
            h.controller.refresh(); h.join(); assertEquals("p", h.state!!.monthData!!.personId)
        }
    }
    @Test fun changingMonthDiscardsPreviousDraftBeforeLoadingAnotherMonth() = runBlocking {
        server().use { server ->
            listOf(config(), monthData(), config(), monthData(value = "2027-01")).forEach { server.enqueue(MockResponse().setBody(it)) }
            val h = Harness(this, server.api()); h.controller.open(); h.join(); h.controller.selectDate(date); h.controller.openSimulation(); assertNotNull(h.state!!.draft)
            h.controller.selectMonth("2027-01"); assertNull(h.state!!.draft); assertNull(h.state!!.monthData); h.join()
            assertEquals("2027-01", h.state!!.monthData!!.month); assertEquals("2027-01-01", h.state!!.selectedDate)
        }
    }
}
