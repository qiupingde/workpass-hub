package com.workpasshub.android

import com.workpasshub.android.data.*
import com.workpasshub.android.data.holiday.*
import com.workpasshub.android.ui.holiday.*
import kotlinx.coroutines.*
import kotlinx.serialization.json.*
import okhttp3.CookieJar
import okhttp3.mockwebserver.*
import org.junit.Assert.*
import org.junit.Test
import java.net.InetAddress
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.TimeUnit

/** Synthetic loopback contracts; these do not assert live server or legal holiday behavior. */
class HolidayContractTest {
    private val config = HolidayConfiguration("company", "person", "Asia/Singapore", false, true, HolidayComponentRule(null, false), HolidayLimits(50, 31, 4))
    private val source = HolidaySource("occurrence", 1, "2026-11-01", "2026-12-02", "personal_observance", "observance", 1, true)
    private val occurrence = HolidayOccurrence("occurrence", 1, "2026-11-01", "active", 2, false, emptyList())
    private val summary = HolidaySummary("observance", 1, "person", "Synthetic person", "confirmed", occurrence, "2026-12-02", 1, null, null, true)
    private val detail = HolidayDetail("observance", 1, "person", "Synthetic person", "confirmed", occurrence, "2026-12-02", 1, null, false, true, 2, "Saved employee note", null, null, null, null, null, HolidayComponent(false, null, "not_configured"), null, null, false, false, false, false, emptyList())
    private val days = (1..30).map { n -> PersonalCalendarDay("2026-11-${n.toString().padStart(2,'0')}", "Asia/Singapore", false, false, "ordinary", if (n == 1) listOf(source) else emptyList(), if (n == 1) listOf("holiday_moved_to_personal_date") else listOf("ordinary_calendar_date")) }
    private fun boot() = Bootstrap(User("user"), company = Company("company", "Holiday QA"), membership = Membership("member", "employee", "person"), permissions = listOf("self.read"))
    private inner class Backend : Dispatcher() {
        val calls = CopyOnWriteArrayList<RecordedRequest>()
        var configuration = config; var dayValues = days; var detailValue = detail; var rows = listOf(summary); var total = 1
        var deny: String? = null; var errorStatus = 403; var delayMs = 0L
        fun error(code: Int) = MockResponse().setResponseCode(code).setBody("""{"code":-1,"message":"private HR applicability","reasonCode":"secret_condition"}""")
        fun ok(value: JsonElement) = MockResponse().setBody(buildJsonObject { put("code", 0); put("data", value) }.toString()).setBodyDelay(delayMs, TimeUnit.MILLISECONDS)
        override fun dispatch(request: RecordedRequest): MockResponse {
            calls += request; val view = request.requestUrl!!.queryParameter("view")
            if (request.method != "GET") return error(405)
            if (view == deny) return error(errorStatus)
            return when (view) {
                "configuration" -> ok(holidayJson.encodeToJsonElement(configuration))
                "days" -> ok(holidayJson.encodeToJsonElement(dayValues))
                "observances" -> { val page = request.requestUrl!!.queryParameter("page")!!.toInt(); ok(holidayJson.encodeToJsonElement(Page(if (page > maxOf(1, (total + 19) / 20)) emptyList() else rows, total, page, 20))) }
                "observance" -> ok(holidayJson.encodeToJsonElement(detailValue))
                else -> error(404)
            }
        }
    }
    private inner class Harness(scope: CoroutineScope, val backend: Backend, server: MockWebServer) {
        var boot = boot(); var denied = 0; var expired = 0
        val api = WorkPassApi("http://127.0.0.1:${server.port}/", CookieJar.NO_COOKIES)
        val c = HolidayController(scope, { api }, { boot }, { expired++ }, { denied++ })
        suspend fun idle() { withTimeout(8000) { while(c.state.value?.loading == true) delay(5) } }
        suspend fun open() { c.open("2026-11"); idle() }
        suspend fun list() { open(); c.history(); idle() }
        suspend fun detail() { list(); c.openDetail(c.state.value!!.history.items.single()); idle() }
    }
    private suspend fun test(scope: CoroutineScope, block: suspend (Harness) -> Unit) { MockWebServer().use { server ->
        val backend = Backend(); server.dispatcher = backend; server.start(InetAddress.getByName("127.0.0.1"), 0)
        val h = Harness(scope, backend, server); try { block(h) } finally { h.c.clear() }
    } }

    @Test fun nullableCalendarConflictCannotBecomeOrdinaryOrFalse() {
        val conflict = days.first().copy(holiday = null, workingOverride = null, classification = "conflict", reasonCodes = listOf("holiday_observance_collision"))
        conflict.validate(); assertNull(holidayJson.decodeFromString<PersonalCalendarDay>(holidayJson.encodeToString(PersonalCalendarDay.serializer(), conflict)).holiday)
        assertTrue(runCatching { conflict.copy(holiday = false).validate() }.isFailure)
        val wire = holidayJson.encodeToJsonElement(conflict).jsonObject - "holiday"
        assertTrue(runCatching { holidayJson.decodeFromJsonElement<PersonalCalendarDay>(JsonObject(wire)) }.isFailure)
    }
    @Test fun originalMovedDateRetainsLinkWithoutBecomingHolidayOrRestDay() { val day = days.first(); day.validate(); assertEquals(false, day.holiday); assertEquals("ordinary", day.classification); assertEquals("2026-12-02", day.sources.single().observedOn); assertNotEquals("rest", day.classification) }
    @Test fun oldSnapshotsAndLeavesKeepAbsentCalendarMetadataAbsent() {
        val calendar = holidayJson.decodeFromString<ScheduleCalendarDay>("""{"date":"2026-11-01","holiday":true,"workingOverride":false}""")
        assertNull(calendar.personalCalendarDay); assertNull(calendar.holidaySource)
        val row = holidayJson.decodeFromString<LeaveRequest>("""{"id":"leave","personId":"person","leaveType":"other","startOn":"2026-11-01","endOn":"2026-11-01","reason":"QA","status":"approved","version":1}""")
        assertNull(row.dayExplanations)
        val preview = holidayJson.decodeFromString<LeavePreview>("""{"managed":true,"canSubmit":true,"durationMinutes":480}"""); preview.validateFor(LeaveDraft()); assertNull(preview.previewFingerprint)
        val oldPlan = holidayJson.decodeFromString<com.workpasshub.android.data.planning.PlanningDay>("""{"date":"2026-11-01","plannedNetMinutes":480,"status":"known","issueCodes":[]}""")
        assertNull(oldPlan.calendar)
        val enriched = oldPlan.copy(calendar = calendar.copy(personalCalendarDay = days.first(), holidaySource = listOf(source)))
        val roundtrip = holidayJson.decodeFromString<com.workpasshub.android.data.planning.PlanningDay>(holidayJson.encodeToString(com.workpasshub.android.data.planning.PlanningDay.serializer(), enriched))
        assertEquals(480, roundtrip.plannedNetMinutes); assertEquals(false, roundtrip.calendar!!.personalCalendarDay!!.holiday)
    }
    @Test fun allRequestedDaysIncludingExclusionsAreRequiredInNewPreview() {
        val draft = LeaveDraft(policyId = "policy", startOn = "2026-11-01", endOn = "2026-11-02")
        val explanations = days.take(2).mapIndexed { i, day -> LeaveDayExplanation(day.date, if(i == 0) "included" else "excluded", emptyList(), day) }
        val p = LeavePreview(true, true, policyId = "policy", durationMinutes = 480, previewFingerprint = "seen-dates", dayExplanations = explanations)
        p.validateFor(draft); assertTrue(runCatching { p.copy(dayExplanations = explanations.take(1)).validateFor(draft) }.isFailure)
        assertTrue(runCatching { p.copy(dayExplanations = listOf(explanations.first(), explanations.first())).validateFor(draft) }.isFailure)
        val unknown = explanations.last().copy(chargeStatus = "unknown")
        assertTrue(runCatching { p.copy(dayExplanations = listOf(explanations.first(), unknown)).validateFor(draft) }.isFailure)
    }
    @Test fun payloadCarriesBothIndependentFingerprintsWithoutClientComputedCharge() {
        val wire = LeaveDraft(policyId = "policy", reason = "QA").submission("funding-frozen", "days-frozen")
        assertEquals("funding-frozen", wire["fundingFingerprint"]!!.jsonPrimitive.content); assertEquals("days-frozen", wire["previewFingerprint"]!!.jsonPrimitive.content)
        assertFalse(wire.containsKey("durationMinutes")); assertFalse(wire.containsKey("dayExplanations")); assertFalse(wire.containsKey("requiredTicks"))
        assertFalse(LeaveDraft().submission().containsKey("previewFingerprint"))
    }
    @Test fun currentRequestIsOwnOnlyAndReadOnly() = runBlocking { test(this) { h ->
        h.open(); assertEquals(30, h.c.state.value!!.days.size)
        val query = h.backend.calls.last().requestUrl!!; assertEquals("days", query.queryParameter("view")); assertEquals("2026-11-01", query.queryParameter("from")); assertEquals("2026-11-30", query.queryParameter("to")); assertNull(query.queryParameter("personId")); assertTrue(h.backend.calls.all { it.method == "GET" })
    } }
    @Test fun currentConflictAndReadFailureDoNotBlockIndependentHistoricalDetail() = runBlocking { test(this) { h ->
        h.backend.deny = "days"; h.open(); assertTrue(h.c.state.value!!.days.isEmpty()); h.c.history(); h.idle(); h.c.openDetail(h.c.state.value!!.history.items.single()); h.idle()
        assertEquals("observance", h.c.state.value!!.detail!!.id); assertFalse(h.c.state.value!!.detail!!.sourceCurrent); assertEquals(2, h.c.state.value!!.detail!!.calendarVersion)
        val query = h.backend.calls.last().requestUrl!!; assertNull(query.queryParameter("from")); assertNull(query.queryParameter("to")); assertNull(query.queryParameter("month"))
    } }
    @Test fun serverPagedHistoryUsesMineAndCorrectsShrunkenLastPageOnce() = runBlocking { test(this) { h ->
        h.list(); h.c.history(2); h.idle(); val calls = h.backend.calls.filter { it.requestUrl!!.queryParameter("view") == "observances" }
        assertEquals(listOf("1", "2", "1"), calls.map { it.requestUrl!!.queryParameter("page") }); assertTrue(calls.all { it.requestUrl!!.queryParameter("scope") == "mine" && it.requestUrl!!.queryParameter("pageSize") == "20" })
        assertEquals(1, h.c.state.value!!.history.page); assertEquals("2026-12-02", h.c.state.value!!.history.items.single().observedOn)
    } }
    @Test fun draftOrForeignPersonCannotAppearInOwnHistory() = runBlocking { test(this) { h ->
        h.backend.rows = listOf(summary.copy(status = "draft", confirmedAt = null)); h.list(); assertTrue(h.c.state.value!!.history.items.isEmpty()); assertEquals("invalid_response", h.c.state.value!!.error)
        h.backend.rows = listOf(summary.copy(personId = "other")); h.c.history(); h.idle(); assertTrue(h.c.state.value!!.history.items.isEmpty())
    } }
    @Test fun forgedOrNonOpenableListReferenceDoesNotSendRequest() = runBlocking { test(this) { h ->
        h.list(); val count = h.backend.calls.size; h.c.openDetail(summary.copy(id = "forged")); h.c.openDetail(summary.copy(canOpenRecord = false)); assertEquals(count, h.backend.calls.size)
        h.c.openSource(source, "other"); h.c.openSource(source.copy(canOpenRecord = false), "person"); assertEquals(count, h.backend.calls.size)
    } }
    @Test fun exactSourceOnlyOpensAuthorizedPersonalObservanceAndValidatesReturnedIdentity() = runBlocking { test(this) { h ->
        h.c.openSource(source, "person"); h.idle(); assertEquals("observance", h.c.state.value!!.detail!!.id)
        h.backend.detailValue = detail.copy(personId = "other"); h.c.refresh(); h.idle(); assertNull(h.c.state.value!!.detail); assertEquals("invalid_response", h.c.state.value!!.error)
        assertTrue(h.backend.calls.none { it.requestUrl!!.queryParameter("view") in listOf("people", "impacts", "occurrences") })
    } }
    @Test fun revokedDetailClearsAllSensitiveStateAndRestoresExactIdOnRetry() = runBlocking { test(this) { h ->
        h.detail(); h.backend.deny = "observance"; h.backend.errorStatus = 404; h.c.refresh(); h.idle(); val s = h.c.state.value!!
        assertNull(s.detail); assertNull(s.configuration); assertTrue(s.history.items.isEmpty()); assertTrue(s.days.isEmpty()); assertEquals("unavailable", s.error); assertEquals(1, h.denied)
        h.backend.deny = null; h.c.refresh(); h.idle(); assertEquals("observance", h.c.state.value!!.detail!!.id)
    } }
    @Test fun failedReadHidesPrivateServerMessageAndCannotLeaveOldCalendarVisible() = runBlocking { test(this) { h ->
        h.open(); h.backend.deny = "days"; h.backend.errorStatus = 503; h.c.refresh(); h.idle(); assertTrue(h.c.state.value!!.days.isEmpty()); assertFalse(h.c.state.value!!.error!!.contains("private")); h.backend.deny = null; h.c.refresh(); h.idle(); assertEquals(30, h.c.state.value!!.days.size)
    } }
    @Test fun sessionExpiryClearsFeatureAndOldServerIsDifferentFromEmptyHistory() = runBlocking { test(this) { h ->
        h.backend.deny = "configuration"; h.backend.errorStatus = 404; h.open(); assertTrue(h.c.state.value!!.unsupported); assertNull(h.c.state.value!!.configuration)
        h.backend.deny = null; h.open(); h.backend.deny = "days"; h.backend.errorStatus = 401; h.c.refresh(); h.idle(); assertNull(h.c.state.value); assertEquals(1, h.expired)
    } }
    @Test fun lateResponseAfterRebindingOrCompanyChangeCannotRestorePrivateRows() = runBlocking { test(this) { h ->
        h.backend.delayMs = 100; h.c.open("2026-11"); delay(20); h.boot = h.boot.copy(membership = Membership("member", "employee", "new-person")); delay(350)
        assertNull(h.c.state.value); assertTrue(h.backend.calls.none { it.requestUrl!!.queryParameter("view") == "days" })
        h.boot = boot(); h.backend.delayMs = 0; h.open(); h.backend.delayMs = 100; h.c.history(); delay(20); h.boot = h.boot.copy(company = Company("other", "Other")); delay(350); assertNull(h.c.state.value)
    } }
    @Test fun missingOrDuplicateCurrentDatesNeverProduceCompleteCalendar() = runBlocking { test(this) { h ->
        h.backend.dayValues = days.dropLast(1); h.open(); assertEquals("invalid_response", h.c.state.value!!.error); assertTrue(h.c.state.value!!.days.isEmpty())
        h.backend.dayValues = days.dropLast(1) + days.first(); h.c.refresh(); h.idle(); assertTrue(h.c.state.value!!.days.isEmpty())
    } }
}
