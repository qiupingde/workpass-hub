package com.workpasshub.android

import com.workpasshub.android.data.*
import com.workpasshub.android.data.planning.*
import com.workpasshub.android.ui.planning.*
import kotlinx.coroutines.*
import kotlinx.serialization.json.*
import okhttp3.CookieJar
import okhttp3.mockwebserver.*
import org.junit.Assert.*
import org.junit.Test
import java.net.InetAddress
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.TimeUnit

/** Synthetic loopback verifies GET contracts, independent history and privacy-sensitive state transitions. */
class PlanningContractTest {
    @get:org.junit.Rule val localizedResources = InlineXmlResourcesRule()

    private val start="2026-10-01"; private val end="2026-10-03"
    private fun boot()=Bootstrap(User("user"),company=Company("company","Planning QA"),membership=Membership("member","employee","person"),permissions=listOf("self.read"))
    private val config=PlanningConfiguration("company","user","person","Asia/Singapore",false,false,"local_clock_minutes",PlanningLimits(31,50))
    private val actual=PlanningActualUsage("available","actual-policy",2,"submit",listOf("submitted","approved"),listOf(PlanningActualWindow("week","work_minutes","2026-09-28","2026-10-04",95,450)),1)
    private val forecast=PlanningForecast("person","Synthetic",start,end,"Asia/Singapore","local_clock_minutes",false,true,960,"not_inferred",listOf(PlanningDay(start,480,"known",emptyList()),PlanningDay("2026-10-02",480,"known",emptyList()),PlanningDay(end,0,"known",emptyList())),listOf(PlanningWindow("week","2026-09-28","2026-10-04",960,null,null,true)),actual,emptyList())
    private val choice=PlanningChoice("choice","slot-demand",0,"person","Synthetic",start,"site","Synthetic site","shift","Saved shift",1,ScheduleDayRule(4,"working",540,1080,listOf(ScheduleInterval(720,780))),"proposed",null,"item","active",true,true)
    private val run=PlanningPublishedRun("run","Published QA","person","Synthetic",start,end,1,"plan",listOf(choice),forecast.copy(snapshot=true),false,PlanningProfileReference("profile","Saved profile",1,PlanningProfileDefinition(600,6,480,2400,null,1)))
    private val summary=PlanningPublishedRunSummary(run.id,run.name,run.personId,run.personName,run.startOn,run.endOn,run.publishedAt,run.planId,false)
    private inner class Backend:Dispatcher() {
        val calls=CopyOnWriteArrayList<RecordedRequest>()
        var configuration=config; var current=forecast; var detail=run; var rows=listOf(summary);var total=1
        var deny:String?=null;var errorStatus=403;var delayMs=0L
        fun error(status:Int)=MockResponse().setResponseCode(status).setBody("""{"code":-1,"message":"private qualification details","reasonCode":"secret_skill_reason"}""")
        fun ok(value:JsonElement)=MockResponse().setBody(buildJsonObject{put("code",0);put("data",value)}.toString()).setBodyDelay(delayMs,TimeUnit.MILLISECONDS)
        override fun dispatch(request:RecordedRequest):MockResponse {
            calls+=request
            if(request.method!="GET")return error(405)
            val view=request.requestUrl!!.queryParameter("view")
            if(view==deny)return error(errorStatus)
            return when(view){
                "configuration" -> ok(planningJson.encodeToJsonElement(configuration))
                "forecast" -> ok(planningJson.encodeToJsonElement(current))
                "publishedRuns" -> { val page=request.requestUrl!!.queryParameter("page")!!.toInt();ok(planningJson.encodeToJsonElement(Page(if(page>maxOf(1,(total+19)/20))emptyList()else rows,total,page,20))) }
                "publishedRun" -> ok(planningJson.encodeToJsonElement(detail))
                "source" -> ok(rosterJson.encodeToJsonElement(RosterSourceDetail("person",start,RosterSelectedSource("plan_item","item",1,"person","Saved source",canOpenRecord=true),"active",choice.effectiveRule)))
                else -> error(404)
            }
        }
    }
    private inner class Harness(scope:CoroutineScope,val backend:Backend,web:MockWebServer) {
        var boot=boot();var denied=0;var expired=0
        val api=WorkPassApi("http://127.0.0.1:${web.port}/",CookieJar.NO_COOKIES)
        val c=PlanningController(scope,{api},{boot},{expired++},{denied++})
        suspend fun idle(){withTimeout(8000){while(c.state.value?.loading==true)delay(5)}}
        suspend fun open(){c.open("person",start,end);idle()}
        suspend fun list(){open();c.published();idle()}
        suspend fun detail(){list();c.openRun(c.state.value!!.runs.items.single());idle()}
    }
    private suspend fun test(scope:CoroutineScope,block:suspend(Harness)->Unit){MockWebServer().use{web->val backend=Backend();web.dispatcher=backend;web.start(InetAddress.getByName("127.0.0.1"),0);val h=Harness(scope,backend,web);try{block(h)}finally{h.c.clear()}}}

    @Test fun plannedAndActualRemainIndependentWithExactCountedStage(){forecast.validate("person",start,end,false);assertEquals(960,forecast.plannedNetMinutes);assertEquals(95,forecast.actualUsage.windows.single().actualMinutes);assertEquals("submit",forecast.actualUsage.enforcementStage);assertEquals(listOf("submitted","approved"),forecast.actualUsage.countedStatuses);assertEquals("not_inferred",forecast.plannedOvertime)}
    @Test fun unknownPlanNeverBecomesZero(){val unknown=forecast.copy(plannedNetMinutes=null,days=forecast.days.map{it.copy(status="unknown",plannedNetMinutes=null)});unknown.validate("person");assertNotEquals(planningMinutes(null),planningMinutes(0));assertTrue(runCatching{unknown.copy(plannedNetMinutes=0).validate("person")}.isFailure)}
    @Test fun missingRequiredMinutesOrActualReferenceFailsDecode(){val json=planningJson.encodeToJsonElement(forecast).jsonObject;assertTrue(runCatching{planningJson.decodeFromJsonElement<PlanningForecast>(JsonObject(json-"plannedNetMinutes"))}.isFailure);assertTrue(runCatching{planningJson.decodeFromJsonElement<PlanningForecast>(JsonObject(json-"actualUsage"))}.isFailure)}
    @Test fun missingOrDuplicatedDaysCannotLookComplete(){assertTrue(runCatching{forecast.copy(days=forecast.days.dropLast(1)).validate("person")}.isFailure);assertTrue(runCatching{forecast.copy(days=listOf(forecast.days.first(),forecast.days.first(),forecast.days.last())).validate("person")}.isFailure)}
    @Test fun withheldAndNotConfiguredAreNotZeroAndCannotCarryActualTotals(){forecast.copy(actualUsage=actual.copy(status="withheld",windows=emptyList())).validate("person");forecast.copy(actualUsage=actual.copy(status="not_configured",windows=emptyList())).validate("person");assertNotEquals(planningLabel("withheld"),planningLabel("not_configured"));assertTrue(runCatching{forecast.copy(actualUsage=actual.copy(status="withheld")).validate("person")}.isFailure)}
    @Test fun crossPersonIssuesOrHistoricalChoicesAreRejected(){assertTrue(runCatching{forecast.copy(issues=listOf(PlanningIssue("private","warning","other",start,null))).validate("person")}.isFailure);assertTrue(runCatching{run.copy(choices=listOf(choice.copy(personId="other"))).validate("person")}.isFailure)}
    @Test fun fixedSourceAndGeneratedSourceUseOnlyExplicitAuthorizedReferences(){assertEquals("item",choice.exactSource!!.id);assertNull(choice.copy(canOpenRecord=false).exactSource);assertEquals("assignment",choice.copy(planItemId=null,source=PlanningSourceRef("assignment","assignment",1)).exactSource!!.id);assertNull(choice.copy(planItemId=null,source=PlanningSourceRef("whole_plan","plan",1)).exactSource)}
    @Test fun oldPayloadRemainsReadableWithoutOptionalPlanningMetadata(){val old=rosterJson.decodeFromString<RosterSelectedSource>("""{"recordType":"assignment","id":"old","version":1,"kind":"team","label":"Existing"}""");assertEquals("team",old.kind);assertNull(old.planningRunId);assertNull(old.plannedSiteId);val oldRun=planningJson.encodeToJsonElement(run).jsonObject-"profileReference";assertNull(planningJson.decodeFromJsonElement<PlanningPublishedRun>(JsonObject(oldRun)).profileReference)}
    @Test fun localClockRangeAndOvernightBreaksDoNotBecomeElapsedRest(){assertTrue(planningRange("2026-10-01","2026-10-31"));assertFalse(planningRange("2026-10-01","2026-11-01"));assertFalse(planningRange(end,start));assertTrue(scheduleMoment("2026-10-31",1800).startsWith("2026-11-01"));assertEquals(600,run.profileReference!!.definition.minRestMinutes);assertEquals(60,choice.effectiveRule.breaks.single().endMinute-choice.effectiveRule.breaks.single().startMinute)}
    @Test fun unknownServerMessagesCannotExposeQualificationText(){assertFalse(planningLabel("secret_skill_reason").contains("secret_skill_reason"));val wire=planningJson.encodeToJsonElement(forecast).jsonObject+("issues" to buildJsonArray{add(buildJsonObject{put("code","unknown");put("severity","warning");put("personId",JsonNull);put("businessDate",JsonNull);put("demandId",JsonNull);put("message","secret HR qualification")})});val decoded=planningJson.decodeFromJsonElement<PlanningForecast>(JsonObject(wire));assertFalse(planningJson.encodeToString(PlanningForecast.serializer(),decoded).contains("secret HR"))}
    @Test fun currentWireUsesExactPersonAndRangeWithoutManagerProfileOrWrites()=runBlocking{test(this){h->h.open();val request=h.backend.calls.last().requestUrl!!;assertEquals("forecast",request.queryParameter("view"));assertEquals("person",request.queryParameter("personId"));assertEquals(start,request.queryParameter("startOn"));assertEquals(end,request.queryParameter("endOn"));assertNull(request.queryParameter("profileId"));assertEquals(960,h.c.state.value!!.forecast!!.plannedNetMinutes);assertTrue(h.backend.calls.all{it.method=="GET"})}}
    @Test fun employeeCannotReadAnotherPersonByClientInput()=runBlocking{test(this){h->h.c.open("other",start,end);h.idle();assertTrue(h.c.state.value!!.unavailable);assertNull(h.c.state.value!!.forecast);assertFalse(h.backend.calls.any{it.requestUrl!!.queryParameter("view")=="forecast"})}}
    @Test fun completeForemanRejectionClearsAllValuesButHistoryIsIndependent()=runBlocking{test(this){h->h.backend.configuration=config.copy(canReadTeam=true);h.backend.deny="forecast";h.open();assertTrue(h.c.state.value!!.unavailable);assertNull(h.c.state.value!!.forecast);h.c.published();h.idle();assertEquals("run",h.c.state.value!!.runs.items.single().id);assertFalse(h.c.state.value!!.unavailable)}}
    @Test fun publishedListIsServerPagedAndInvalidPageFallsBackOnce()=runBlocking{test(this){h->h.list();h.c.published(2);h.idle();assertEquals(1,h.c.state.value!!.runs.page);val calls=h.backend.calls.filter{it.requestUrl!!.queryParameter("view")=="publishedRuns"};assertEquals(listOf("1","2","1"),calls.map{it.requestUrl!!.queryParameter("page")});assertTrue(calls.all{it.requestUrl!!.queryParameter("pageSize")=="20"})}}
    @Test fun exactPublishedReadHasNoCurrentRangeAndNeverOpensManagerRun()=runBlocking{test(this){h->h.detail();val q=h.backend.calls.last().requestUrl!!;assertEquals("publishedRun",q.queryParameter("view"));assertEquals("run",q.queryParameter("id"));assertNull(q.queryParameter("startOn"));assertNull(q.queryParameter("month"));assertTrue(h.c.state.value!!.run!!.forecast.snapshot);assertFalse(h.backend.calls.any{it.requestUrl!!.queryParameter("view") in listOf("run","skills","qualifications","candidates","choices")})}}
    @Test fun forgedRunOrChoiceDoesNotTriggerRead()=runBlocking{test(this){h->h.list();val size=h.backend.calls.size;h.c.openRun(summary.copy(id="forged"));assertEquals(size,h.backend.calls.size);h.c.openRun(summary);h.idle();val count=h.backend.calls.size;h.c.source(choice.copy(id="forged"));assertEquals(count,h.backend.calls.size)}}
    @Test fun historicalSnapshotKeepsSavedRuleAndCurrentSourceFlagSeparate()=runBlocking{test(this){h->h.backend.detail=run.copy(forecast=run.forecast.copy(sourceCurrent=false));h.detail();assertFalse(h.c.state.value!!.run!!.forecast.sourceCurrent!!);assertEquals(960,h.c.state.value!!.run!!.forecast.plannedNetMinutes);assertEquals(1,h.c.state.value!!.run!!.profileReference!!.revision)}}
    @Test fun exactSourceReadRechecksCurrentPersonAndDate()=runBlocking{test(this){h->h.detail();h.c.source(choice);h.idle();val q=h.backend.calls.last().requestUrl!!;assertEquals("/api/hr/roster",q.encodedPath);assertEquals("source",q.queryParameter("view"));assertEquals("item",q.queryParameter("id"));assertEquals(start,q.queryParameter("businessDate"));assertEquals("person",q.queryParameter("personId"));assertNull(q.queryParameter("month"));assertEquals("item",h.c.state.value!!.source!!.source.id)}}
    @Test fun revokedSourceReadClearsParentsAndSourceButRetryUsesSameExactTarget()=runBlocking{test(this){h->h.detail();h.c.source(choice);h.idle();h.backend.deny="source";h.c.refresh();h.idle();val s=h.c.state.value!!;assertNull(s.run);assertNull(s.source);assertNull(s.choice);assertTrue(s.runs.items.isEmpty());assertTrue(s.unavailable);assertEquals(1,h.denied);h.backend.deny=null;h.c.refresh();h.idle();assertEquals("item",h.c.state.value!!.source!!.source.id)}}
    @Test fun failedReadRemovesOldCurrentNumbersAndRestoresOnExplicitRefresh()=runBlocking{test(this){h->h.open();h.backend.deny="forecast";h.backend.errorStatus=503;h.c.refresh();h.idle();assertNull(h.c.state.value!!.forecast);assertFalse(h.c.state.value!!.error!!.contains("private"));h.backend.deny=null;h.c.refresh();h.idle();assertEquals(960,h.c.state.value!!.forecast!!.plannedNetMinutes)}}
    @Test fun unsupportedOldServiceIsDifferentFromMissingPublishedRecord()=runBlocking{test(this){h->h.backend.deny="configuration";h.backend.errorStatus=404;h.open();assertTrue(h.c.state.value!!.unsupported);h.backend.deny=null;h.detail();h.backend.deny="publishedRun";h.c.refresh();h.idle();assertTrue(h.c.state.value!!.unavailable);assertFalse(h.c.state.value!!.unsupported);assertNull(h.c.state.value!!.run)}}
    @Test fun unauthorizedExpiresSessionAndRemovesForecast()=runBlocking{test(this){h->h.open();h.backend.deny="forecast";h.backend.errorStatus=401;h.c.refresh();h.idle();assertNull(h.c.state.value);assertEquals(1,h.expired)}}
    @Test fun configurationIdentityOrResponsePersonMismatchIsNotDisplayed()=runBlocking{test(this){h->h.backend.configuration=config.copy(companyId="other");h.open();assertNull(h.c.state.value!!.forecast);h.backend.configuration=config;h.backend.current=forecast.copy(personId="other");h.c.refresh();h.idle();assertNull(h.c.state.value!!.forecast);assertNotNull(h.c.state.value!!.error)}}
    @Test fun accountMembershipAndPermissionChangesDiscardDelayedResult()=runBlocking{test(this){h->h.open();h.backend.delayMs=90;h.c.refresh();delay(20);h.boot=h.boot.copy(membership=Membership("changed","foreman","person"),permissions=listOf("team.read"));delay(220);assertNull(h.c.state.value)}}
    @Test fun clearCancelsDelayedResponseAndNeverRefillsSignedOutState()=runBlocking{test(this){h->h.backend.delayMs=90;h.c.open("person",start,end);delay(20);h.c.clear();delay(220);assertNull(h.c.state.value)}}
    @Test fun publishedSummaryHasNoComputedForecastUntilExactRead()=runBlocking{test(this){h->h.list();val encoded=planningJson.encodeToJsonElement(h.c.state.value!!.runs.items.single()).jsonObject;assertFalse(encoded.containsKey("forecast"));assertFalse(encoded.containsKey("choices"));assertFalse(encoded.containsKey("sourceCurrent"));assertNull(h.c.state.value!!.run);assertEquals(0,h.backend.calls.count{it.requestUrl!!.queryParameter("view")=="publishedRun"})}}
    @Test fun historicalPlanStaysFrozenWhileCurrentActualReferenceHasANewReadTime()=runBlocking{test(this){h->h.detail();val old=h.c.state.value!!.run!!;h.backend.detail=run.copy(forecast=run.forecast.copy(actualUsage=actual.copy(observedAt=2,windows=listOf(actual.windows.single().copy(actualMinutes=120)))));h.c.refresh();h.idle();val now=h.c.state.value!!.run!!;assertEquals(old.forecast.plannedNetMinutes,now.forecast.plannedNetMinutes);assertEquals(120,now.forecast.actualUsage.windows.single().actualMinutes);assertEquals(2L,now.forecast.actualUsage.observedAt);assertEquals(old.forecast.sourceCurrent,now.forecast.sourceCurrent)}}
    @Test fun computedWeekWindowsMayCrossRequestYearLimitsWithoutExpandingUserRange(){
        for((date,left,right) in listOf(Triple("2000-01-01","1999-12-27","2000-01-02"),Triple("2199-12-31","2199-12-30","2200-01-05"))){
            forecast.copy(startOn=date,endOn=date,plannedNetMinutes=480,days=listOf(PlanningDay(date,480,"known",emptyList())),windows=listOf(PlanningWindow("week",left,right,480,null,null,true)),actualUsage=actual.copy(windows=listOf(actual.windows.single().copy(startOn=left,endOn=right)))).validate("person",date,date,false)
        }
        assertFalse(planningRange("1999-12-31","2000-01-01"));assertFalse(planningRange("2199-12-31","2200-01-01"))
        assertTrue(runCatching{forecast.copy(windows=listOf(forecast.windows.single().copy(startOn="1998-12-31"))).validate("person")}.isFailure)
    }
}
