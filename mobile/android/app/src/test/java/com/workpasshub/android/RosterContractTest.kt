package com.workpasshub.android

import com.workpasshub.android.data.*
import com.workpasshub.android.data.attendance.*
import com.workpasshub.android.ui.roster.*
import kotlinx.coroutines.*
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.*
import okhttp3.CookieJar
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.*
import org.junit.Test
import java.util.concurrent.TimeUnit

/** Loopback protocol tests; no production company or credentials. */
class RosterContractTest {
    @get:org.junit.Rule val localizedResources = InlineXmlResourcesRule()

    private val date = "2026-11-01"
    private fun selected(open: Boolean = true, kind: String = "team") = """{"recordType":"plan_item","id":"item-1","version":2,"kind":"$kind","label":"Learning source","planId":"plan-1","planRevision":3,"shiftId":"shift-1","shiftRevision":1,"canOpenRecord":$open}"""
    private fun source(status: String = "scheduled", open: Boolean = true) = """{"resolverVersion":"c2-1","businessDate":"$date","status":"$status","unassignedReason":${if(status=="unassigned")"\"explicit\"" else "null"},"selected":${if(status=="scheduled")selected(open)else"null"},"highestCandidateCount":${if(status=="conflict")2 else 1},"shadowedCandidateCount":1,"effectiveRule":{"weekday":7,"dayType":"work","startMinute":1320,"endMinute":1800,"breaks":[{"startMinute":1440,"endMinute":1470}]}}"""
    private val control = """{"version":4,"locked":true,"protectionCodes":["attendance_adopted"],"canLock":false,"canUnlock":false}"""
    private fun day(status: String = "scheduled", open: Boolean = true, person: String = "p") = """{"personId":"$person","personName":"Learning person","businessDate":"$date","timezone":"Asia/Singapore","scheduleSource":${source(status,open)},"dayControl":$control,"actualDates":["$date","2026-11-02"],"candidates":[${selected(open)}],"latestSnapshotId":"snapshot-1","latestCalculationId":"calc-1","canReadHistory":true}"""
    private fun preview(withSource: Boolean = true) = """{"personId":"p","personName":"Learning person","businessDate":"$date","timezone":"Asia/Singapore","status":"ready","measurementBasis":"local_clock_minutes","source":{"kind":"manual_simulation","calendarVersion":2${if(withSource)",\"scheduleSource\":${source()},\"dayControl\":$control"else""}},"plannedMinutes":450,"canSaveSnapshot":true}"""
    private fun snapshot(withSource: Boolean = true) = """{"id":"snapshot-1","personId":"p","personName":"Learning person","businessDate":"$date","createdAt":10,"status":"preview","preview":${preview(withSource)}}"""
    private fun calculation() = preview().dropLast(1) + """, "id":"calc-1","sourceCurrent":false,"canSave":false,"canCreateDrafts":false}"""
    private fun entry(id: String = "snapshot-1", open: Boolean = true) = """{"id":"$id","personId":"p","businessDate":"$date","type":"schedule_snapshot","createdAt":10,"canOpenRecord":$open}"""
    private fun page(items: String, total: Int = 1, page: Int = 1) = """{"items":[$items],"total":$total,"page":$page,"pageSize":20}"""
    private fun response(data: String) = MockResponse().setBody("""{"code":0,"data":$data}""")
    private fun server() = MockWebServer().apply { start(java.net.InetAddress.getByName("127.0.0.1"),0) }
    private fun MockWebServer.api() = WorkPassApi("http://127.0.0.1:$port/",CookieJar.NO_COOKIES)
    private class Harness(scope: CoroutineScope, api: WorkPassApi) {
        var boot: Bootstrap? = Bootstrap(user=User(id="u"),company=Company("c","Learning company"))
        var unauthorized = 0
        var denied = 0
        val c=RosterController(scope,{api},{boot},{unauthorized++},{denied++})
        suspend fun idle() { withTimeout(4000) { while(c.state.value?.loading==true)delay(5) } }
    }

    @Test fun legacyOptionalFieldsStayUnknownWithoutInventingCurrentSource() {
        val value=rosterJson.decodeFromString<SchedulePreview>(preview(false))
        assertNull(value.source.scheduleSource);assertNull(value.source.dayControl)
        assertFalse(rosterJson.encodeToString(value).contains("canSaveSnapshot"))
        val month=rosterJson.decodeFromString<ScheduleMonthDay>("""{"businessDate":"$date","status":"unassigned","calendar":{"date":"$date"}}""")
        val day=rosterJson.decodeFromString<AttendanceDay>("""{"personId":"p","personName":"Learning person","businessDate":"$date","timezone":"Asia/Singapore","status":"missing"}""")
        assertNull(month.scheduleSource);assertNull(day.dayControl)
    }
    @Test fun evidenceKindAndRosterOriginAreIndependentAndHistoricalValuesSurvive() {
        val manual=rosterJson.decodeFromString<SchedulePreview>(preview())
        val actual=attendanceSchedulePreview(rosterJson.parseToJsonElement(calculation()).jsonObject)
        assertEquals("manual_simulation",manual.source.kind);assertEquals("attendance_evidence",actual.source.kind)
        assertEquals("team",actual.source.scheduleSource!!.selected!!.kind)
        assertEquals(manual.source.scheduleSource,actual.source.scheduleSource)
        assertEquals(3,actual.source.scheduleSource!!.selected!!.planRevision)
        assertEquals(false,attendanceJson.decodeFromJsonElement<AttendanceCalculationMetadata>(rosterJson.parseToJsonElement(calculation())).sourceCurrent)
    }
    @Test fun explicitUnassignedAndConflictingSourcesDoNotProduceARule() {
        val value=rosterJson.decodeFromString<SchedulePreview>(preview())
        val explicit=rosterJson.decodeFromString<RosterScheduleSource>(source("unassigned"))
        assertEquals("explicit",explicit.unassignedReason);assertNull(explicit.selected)
        assertNull(value.copy(source=value.source.copy(scheduleSource=explicit)).effectiveRosterRule())
        val conflict=rosterJson.decodeFromString<RosterScheduleSource>(source("conflict"))
        assertEquals(2,conflict.highestCandidateCount);assertNull(conflict.selected)
        assertNull(value.copy(source=value.source.copy(scheduleSource=conflict)).effectiveRosterRule())
    }
    @Test fun savedEffectiveRulePreservesCrossNightDayPatternOverride() {
        val value=rosterJson.decodeFromString<SchedulePreview>(preview())
        assertEquals(1320,value.effectiveRosterRule()!!.startMinute)
        assertEquals(1800,value.effectiveRosterRule()!!.endMinute)
        assertEquals("2026-11-02 00:30",scheduleMoment(date,value.effectiveRosterRule()!!.breaks.single().endMinute))
        assertEquals(450,value.plannedMinutes)
        val rounding=ScheduleRounding(0,1,"floor")
        val savedSunday=ScheduleDayRule(7,"work",540,1080,listOf(ScheduleInterval(720,780)))
        val oldShift=ScheduleShift("old-shift","old-key",1,1,"published",false,ScheduleShiftDefinition("OLD","Saved definition",true,"2026-01-01",days=listOf(savedSunday,ScheduleDayRule(2,"rest")),earlyOvertime=rounding,lateOvertime=rounding,restDay=rounding,publicHoliday=rounding,lateGraceMinutes=0,earlyLeaveGraceMinutes=0,graceMode="anomaly_only"))
        val legacy=value.copy(source=value.source.copy(scheduleSource=null,dayControl=null),shift=oldShift)
        assertEquals(savedSunday,legacy.effectiveRosterRule())
        // A current roster override takes precedence over the saved shift's weekly pattern.
        assertEquals(1320,value.copy(shift=oldShift).effectiveRosterRule()!!.startMinute)
    }
    @Test fun unknownRecordTypesNeverBecomeLinksAndUnknownCodesStayGeneric() {
        val value=rosterJson.decodeFromString<RosterSelectedSource>(selected())
        assertTrue(value.mayOpen);assertFalse(value.copy(recordType="external").mayOpen)
        assertFalse(value.copy(canOpenRecord=false).mayOpen)
        assertFalse(rosterProtectionLabel("internal_private_value").contains("internal_private_value"))
        assertFalse(rosterLabel("future_source_kind").contains("future_source_kind"))
    }
    @Test fun rosterQueriesCarryExactPersonDateCompanyAndServerPagination() = runBlocking {
        server().use { s ->
            s.enqueue(response(day()));s.enqueue(response("""{"personId":"p","businessDate":"$date","source":${selected()},"lifecycle":"active"}"""));s.enqueue(response(page("",0,2)))
            val api=s.api();api.rosterDay("c","p",date);api.rosterSource("c","p",date,"plan_item","item-1");api.rosterHistory("c","p",date,2)
            val requests=List(3){s.takeRequest()};requests.forEach { assertEquals("GET",it.method);assertEquals("/api/hr/roster",it.requestUrl!!.encodedPath);assertEquals("c",it.requestUrl!!.queryParameter("companyId"));assertEquals("p",it.requestUrl!!.queryParameter("personId"));assertEquals(date,it.requestUrl!!.queryParameter("businessDate")) }
            assertEquals("item-1",requests[1].requestUrl!!.queryParameter("id"));assertEquals("plan_item",requests[1].requestUrl!!.queryParameter("recordType"))
            assertEquals("2",requests[2].requestUrl!!.queryParameter("page"));assertEquals("20",requests[2].requestUrl!!.queryParameter("pageSize"))
        }
    }
    @Test fun exactSnapshotHasNoCurrentMonthAndRejectsAnotherPersonsRecord() = runBlocking {
        server().use { s ->
            s.enqueue(response(page(snapshot())));s.enqueue(response(page(snapshot().replace("\"personId\":\"p\"","\"personId\":\"other\""))))
            assertEquals("snapshot-1",s.api().scheduleSnapshot("c","p","snapshot-1")!!.id)
            val url=s.takeRequest().requestUrl!!;assertNull(url.queryParameter("month"));assertEquals("snapshot-1",url.queryParameter("id"));assertEquals("p",url.queryParameter("personId"))
            try {s.api().scheduleSnapshot("c","p","snapshot-1");fail("Unrelated person must be rejected")}catch(_:IllegalArgumentException){}
        }
    }
    @Test fun actualExactHistoryPreservesFreshnessAndCapabilitiesAndUsesNoMonth() = runBlocking {
        server().use { s ->
            s.enqueue(response(calculation()));val value=s.api().attendanceSavedCalculation("c","p",date,"calc-1")
            assertFalse(value.getValue("sourceCurrent").jsonPrimitive.boolean);assertFalse(value.getValue("canCreateDrafts").jsonPrimitive.boolean)
            val url=s.takeRequest().requestUrl!!;assertEquals("calculation",url.queryParameter("view"));assertEquals("calc-1",url.queryParameter("id"));assertNull(url.queryParameter("month"))
        }
    }
    @Test fun wrongSavedCalculationIdPersonOrDateCannotBeDisplayed() = runBlocking {
        server().use { s ->
            listOf(calculation().replace("calc-1","other"),calculation().replace("\"personId\":\"p\"","\"personId\":\"other\""),calculation().replace(date,"2026-11-02")).forEach { body ->
                s.enqueue(response(body));try {s.api().attendanceSavedCalculation("c","p",date,"calc-1");fail("Mismatched target must fail")}catch(_:IllegalArgumentException){}
            }
            assertEquals(3,s.requestCount)
        }
    }
    @Test fun restrictedSourceCannotRequestDetailsOrAnyMutation() = runBlocking {
        server().use { s -> s.enqueue(response(day(open=false)));val h=Harness(this,s.api());h.c.openDay("p",date);h.idle();h.c.source(h.c.state.value!!.day!!.candidates.single());assertEquals(RosterView.DAY,h.c.state.value!!.view);assertEquals(1,s.requestCount);h.c.clear() }
    }
    @Test fun outsideScopeBlocksCurrentSourcesButHistoryRechecksIndependentAuthority() = runBlocking {
        server().use { s ->
            s.enqueue(response(day("outside_scope")));s.enqueue(response(page(entry())))
            val h=Harness(this,s.api());h.c.openDay("p",date);h.idle()
            h.c.source(h.c.state.value!!.day!!.candidates.single());h.c.latestSnapshot();h.c.latestCalculation()
            assertEquals(1,s.requestCount);assertEquals(RosterView.DAY,h.c.state.value!!.view)
            h.c.history();h.idle();assertEquals(RosterView.HISTORY,h.c.state.value!!.view);assertEquals("snapshot-1",h.c.state.value!!.history.items.single().id);h.c.clear()
        }
    }
    @Test fun deniedCurrentDayDoesNotHideIndependentAuthorizedOldHistory() = runBlocking {
        server().use { s ->
            s.enqueue(MockResponse().setResponseCode(403).setBody("""{"message":"Current overnight scope denied"}"""));s.enqueue(response(page(entry())));s.enqueue(response(page(snapshot(false))))
            val h=Harness(this,s.api());h.c.openDay("p",date);h.idle();assertNull(h.c.state.value!!.day)
            h.c.history();h.idle();assertFalse(h.c.state.value!!.unavailable);h.c.openHistory(h.c.state.value!!.history.items.single());h.idle();assertEquals("snapshot-1",h.c.state.value!!.snapshot!!.id)
            h.c.back();assertEquals(RosterView.HISTORY,h.c.state.value!!.view);h.c.back();assertNull(h.c.state.value)
        }
    }
    @Test fun revokedExactSourceClearsParentAndChildDetails() = runBlocking {
        server().use { s ->
            s.enqueue(response(day()));s.enqueue(response("""{"personId":"p","businessDate":"$date","source":${selected()},"lifecycle":"active"}"""));s.enqueue(MockResponse().setResponseCode(403).setBody("""{"message":"Denied"}"""))
            val h=Harness(this,s.api());h.c.openDay("p",date);h.idle();h.c.source(h.c.state.value!!.day!!.candidates.single());h.idle();assertNotNull(h.c.state.value!!.source)
            h.c.refresh();assertNull(h.c.state.value!!.source);h.idle();assertTrue(h.c.state.value!!.unavailable);assertNull(h.c.state.value!!.day);assertTrue(h.c.state.value!!.history.items.isEmpty());assertEquals(1,h.denied);h.c.back();assertNull(h.c.state.value!!.day);h.c.clear()
        }
    }
    @Test fun missingHistoricalSnapshotClearsSavedDataAndDoesNotFallbackToCurrentMonth() = runBlocking {
        server().use { s ->
            s.enqueue(response(page(snapshot(false))));s.enqueue(MockResponse().setResponseCode(404).setBody("""{"message":"Gone"}"""))
            val h=Harness(this,s.api());h.c.openSnapshot("p",date,"snapshot-1");h.idle();assertNotNull(h.c.state.value!!.snapshot);assertNull(h.c.state.value!!.snapshot!!.preview.source.scheduleSource)
            h.c.refresh();h.idle();assertTrue(h.c.state.value!!.unavailable);assertNull(h.c.state.value!!.snapshot);assertEquals(2,s.requestCount);h.c.clear()
        }
    }
    @Test fun historyRemainsReachableForExplicitUnassignedDayAndReturnsToSamePage() = runBlocking {
        server().use { s ->
            s.enqueue(response(day("unassigned")));s.enqueue(response(page(entry(),21,2)));s.enqueue(response(page(snapshot())))
            val h=Harness(this,s.api());h.c.openDay("p",date);h.idle();h.c.history(2);h.idle();h.c.openHistory(h.c.state.value!!.history.items.single());h.idle();assertEquals(RosterView.SNAPSHOT,h.c.state.value!!.view)
            h.c.back();assertEquals(RosterView.HISTORY,h.c.state.value!!.view);assertEquals(2,h.c.state.value!!.history.page);assertNull(h.c.state.value!!.snapshot);h.c.clear()
        }
    }
    @Test fun shrinkingHistoryCorrectsOutOfRangePageOnce() = runBlocking {
        server().use { s ->
            s.enqueue(response(day()));s.enqueue(response(page("",20,2)));s.enqueue(response(page(entry(),20,1)))
            val h=Harness(this,s.api());h.c.openDay("p",date);h.idle();h.c.history(2);h.idle();assertEquals(1,h.c.state.value!!.history.page);assertEquals(3,s.requestCount);assertEquals("snapshot-1",h.c.state.value!!.history.items.single().id);h.c.clear()
        }
    }
    @Test fun unlistedOrRestrictedHistoricalRecordsCannotMakeARequest() = runBlocking {
        server().use { s ->
            s.enqueue(response(day()));s.enqueue(response(page(entry(open=false))))
            val h=Harness(this,s.api());h.c.openDay("p",date);h.idle();h.c.history();h.idle();val item=h.c.state.value!!.history.items.single();h.c.openHistory(item);h.c.openHistory(item.copy(id="forged",canOpenRecord=true));assertEquals(2,s.requestCount);assertEquals(RosterView.HISTORY,h.c.state.value!!.view);h.c.clear()
        }
    }
    @Test fun unauthorizedResponseClearsSessionInsteadOfLeavingHistoricalCapabilities() = runBlocking {
        server().use { s -> s.enqueue(MockResponse().setResponseCode(401).setBody("""{"message":"Expired"}"""));val h=Harness(this,s.api());h.c.openCalculation("p",date,"calc-1");h.idle();assertNull(h.c.state.value);assertEquals(1,h.unauthorized) }
    }
    @Test fun companyOrUserSwitchDiscardsDelayedResponse() = runBlocking {
        server().use { s ->
            s.enqueue(response(day()).setBodyDelay(150,TimeUnit.MILLISECONDS));val h=Harness(this,s.api());h.c.openDay("p",date)
            withContext(Dispatchers.IO){assertNotNull(s.takeRequest(2,TimeUnit.SECONDS))};h.boot=h.boot!!.copy(user=User(id="another"),company=Company("new","New company"));h.c.clear();delay(220);assertNull(h.c.state.value)
        }
    }
    @Test fun sameCompanyMembershipChangeDiscardsDelayedDataAndClearsParent() = runBlocking {
        server().use { s ->
            s.enqueue(response(day()).setBodyDelay(150,TimeUnit.MILLISECONDS));val h=Harness(this,s.api());h.boot=h.boot!!.copy(membership=Membership("m","foreman","p"),permissions=listOf("time.read"));h.c.openDay("p",date)
            withContext(Dispatchers.IO){assertNotNull(s.takeRequest(2,TimeUnit.SECONDS))}
            h.boot=h.boot!!.copy(membership=Membership("m","employee","new-person"),permissions=listOf("self.read"));delay(250)
            assertNull(h.c.state.value);assertEquals(1,h.denied)
        }
    }
    @Test fun wrongPersonDayAndHistoryPayloadAreRejectedWithoutDisplayingThem() = runBlocking {
        server().use { s ->
            s.enqueue(response(day(person="other")));s.enqueue(response(day()));s.enqueue(response(page(entry().replace("\"personId\":\"p\"","\"personId\":\"other\""))))
            val h=Harness(this,s.api());h.c.openDay("p",date);h.idle();assertNull(h.c.state.value!!.day);assertNotNull(h.c.state.value!!.error)
            h.c.refresh();h.idle();h.c.history();h.idle();assertTrue(h.c.state.value!!.history.items.isEmpty());assertNotNull(h.c.state.value!!.error);h.c.clear()
        }
    }
    @Test fun networkFailureClearsChildAndRetryUsesExactOriginalTarget() = runBlocking {
        server().use { s ->
            s.enqueue(response(page(snapshot())));s.enqueue(MockResponse().setResponseCode(503).setBody("""{"message":"Unavailable"}"""));s.enqueue(response(page(snapshot())))
            val h=Harness(this,s.api());h.c.openSnapshot("p",date,"snapshot-1");h.idle();h.c.refresh();assertNull(h.c.state.value!!.snapshot);h.idle();assertNull(h.c.state.value!!.snapshot);h.c.refresh();h.idle();assertEquals("snapshot-1",h.c.state.value!!.snapshot!!.id)
            List(3){s.takeRequest()}.forEach {assertEquals("snapshot-1",it.requestUrl!!.queryParameter("id"));assertNull(it.requestUrl!!.queryParameter("month"))};h.c.clear()
        }
    }
    @Test fun unknownServerReasonCodeIsNeverDisplayedRaw() = runBlocking {
        server().use { s ->
            s.enqueue(MockResponse().setResponseCode(409).setBody("""{"code":1,"message":"Cannot read","data":{"reasonCode":"internal_detail_xyz"}}"""))
            val h=Harness(this,s.api());h.c.openDay("p",date);h.idle();assertFalse(h.c.state.value!!.error.orEmpty().contains("internal_detail_xyz"));h.c.clear()
        }
    }
}
