package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.data.*
import com.workpasshub.android.data.planning.*
import com.workpasshub.android.ui.WorkPassViewModel
import com.workpasshub.android.ui.planning.*
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.time.LocalDate
import java.util.Locale

/** Explicit local synthetic fixture only. All business navigation is native; no planning writes or HR credentials. */
@RunWith(AndroidJUnit4::class)
class LivePlanningQaTest {
    @get:Rule val compose=createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private val c get()=model.planningController
    private val cases by lazy { planningJson.parseToJsonElement(File(compose.activity.getExternalFilesDir(null),"qa-c3c-cases.json").readText()).jsonObject }
    private fun value(key:String)=cases.getValue(key).jsonPrimitive.content
    private fun tag(name:String)=compose.onNodeWithTag(name)
    private fun idle(allowError:Boolean=false){compose.waitUntil(100_000){!model.state.value.loading && !model.state.value.busy && c.state.value?.loading!=true};if(!allowError){assertNull(model.state.value.error);assertNull(c.state.value?.error)}}
    private fun click(target:String,allowError:Boolean=false){tag("planning-content").performScrollToNode(hasTestTag(target));tag(target).performClick();idle(allowError)}
    private fun shot(name:String)=qa.screenshot("c3c-${qa.arg("phase")}-${Locale.getDefault().language}-$name")
    private fun selectCompany(id:String){idle();val boot=model.state.value.boot!!;if(boot.company!!.id!=id){compose.onNodeWithText(boot.company.name).performClick();compose.onNodeWithText(boot.companies.single{it.id==id}.name).performScrollTo().assertIsDisplayed().performClick();compose.waitUntil(100_000){model.state.value.boot?.company?.id==id && !model.state.value.busy};idle()};assertEquals(id,model.state.value.boot!!.company!!.id)}
    private fun dismiss(){if(c.state.value?.error!=null){tag("planning-error-close").performClick();idle()}}
    private fun setRange(allowError:Boolean=false){
        tag("planning-content").performScrollToNode(hasTestTag("planning-start"));tag("planning-start").performTextReplacement(value("startOn"))
        tag("planning-content").performScrollToNode(hasTestTag("planning-end"));tag("planning-end").performTextReplacement(value("endOn"))
        click("planning-range-apply",allowError)
    }
    private fun start(role:String="employee",allowError:Boolean=false){
        assumeTrue(qa.args.getString("planning")=="true");assertEquals("seeded-by-real-http",value("status"));assertEquals(qa.arg("companyId"),value("companyId"));assertEquals("0.9.0",BuildConfig.VERSION_NAME)
        idle();compose.runOnIdle{c.clear()}
        if(model.state.value.boot!=null && model.state.value.boot!!.user.email!=qa.arg("${role}Email"))qa.logout()
        if(model.state.value.boot==null){Thread.sleep(11_000);qa.node(R.string.server_address).performTextReplacement(qa.arg("server"));qa.node(R.string.email).performTextReplacement(qa.arg("${role}Email"));qa.node(R.string.password).performTextReplacement(qa.arg("password"));qa.node(R.string.password).performImeAction();qa.waitFor(R.string.home);idle()}
        selectCompany(qa.arg("companyId"));qa.nav("home")
        tag("home-list").performScrollToNode(hasText(qa.text(R.string.schedule_title)));qa.node(R.string.schedule_title).performClick();idle()
        val month=value("startOn").take(7);val old=model.state.value.schedule!!.month
        if(old!=month){tag("schedule-list").performScrollToNode(hasText(old));compose.onNodeWithText(old).performClick();qa.selectDate(LocalDate.parse("$month-01"));idle()}
        if(role!="employee"){
            tag("schedule-list").performScrollToNode(hasTestTag("schedule-team"));tag("schedule-team").performClick();idle()
            tag("schedule-list").performScrollToNode(hasTestTag("schedule-person"));tag("schedule-person").performClick();idle()
            var attempts=0
            while(model.state.value.schedule!!.people.items.none{it.id==value("personId")} && attempts++<10){qa.node(R.string.load_more).performScrollTo().performClick();idle()}
            val person=model.state.value.schedule!!.people.items.single{it.id==value("personId")}
            compose.onNodeWithText("${person.name} · ${person.personCode}").performScrollTo().assertIsDisplayed().performClick();idle()
        }
        tag("schedule-list").performScrollToNode(hasTestTag("schedule-planning"));tag("schedule-planning").performClick();idle(true);dismiss();setRange(allowError)
        assertEquals(value("companyId"),c.state.value!!.identity.company);assertEquals(value("personId"),c.state.value!!.personId)
    }
    private fun openRun(id:String=value("publishedRunId"),checkPages:Boolean=false){
        tag("planning-published").performClick();idle()
        val minimum=cases["minVisiblePublishedRuns"]?.jsonPrimitive?.int ?: 1
        assertTrue(c.state.value!!.runs.total>=minimum)
        if(checkPages && minimum>20){click("planning-next");assertEquals(2,c.state.value!!.runs.page);shot("published-page-two");click("planning-prev")}
        var pages=0
        while(c.state.value!!.runs.items.none{it.id==id} && c.state.value!!.runs.page*c.state.value!!.runs.pageSize<c.state.value!!.runs.total && pages++<20)click("planning-next")
        assertTrue("Fixture exact published ID must be present in authorized pages",c.state.value!!.runs.items.any{it.id==id})
        click("planning-run-$id");assertEquals(id,c.state.value!!.run!!.id)
    }
    private fun checkForecast(f:PlanningForecast,published:Boolean){
        f.validate(value("personId"),saved=published);assertEquals("not_inferred",f.plannedOvertime)
        val key=if(published)"expectedPublishedNetMinutes" else "expectedPlannedNetMinutes"
        cases[key]?.let{assertEquals(if(it is JsonNull)null else it.jsonPrimitive.int,f.plannedNetMinutes)}
        assertTrue(f.actualUsage.observedAt>0)
        cases["expectedActualStatus"]?.let{assertEquals(it.jsonPrimitive.content,f.actualUsage.status)}
        cases["expectedActualWindows"]?.jsonArray?.forEach { row ->
            val e=row.jsonObject;val actual=f.actualUsage.windows.single{it.window==e.getValue("window").jsonPrimitive.content && it.metric==e.getValue("metric").jsonPrimitive.content && it.startOn==e.getValue("startOn").jsonPrimitive.content};assertEquals(e.getValue("actualMinutes").jsonPrimitive.int,actual.actualMinutes)
            val amount=planningMinutes(actual.actualMinutes);tag("planning-content").performScrollToNode(hasText(amount));compose.onNodeWithText(amount).assertIsDisplayed();shot("${if(published)"frozen" else "current"}-actual-minutes")
        }
        cases[if(published)"expectedPublishedDays" else "expectedCurrentDays"]?.jsonArray?.forEach { row ->
            val e=row.jsonObject;val date=e.getValue("date").jsonPrimitive.content;val minutes=e.getValue("minutes").jsonPrimitive.int
            assertEquals(minutes,f.days.single{it.date==date}.plannedNetMinutes)
            tag("planning-content").performScrollToNode(hasTestTag("planning-day-$date"));tag("planning-day-$date").assertTextEquals(planningMinutes(minutes));shot("${if(published)"frozen" else "current"}-day-$date")
        }
    }
    private fun finish(){compose.runOnIdle{c.clear();model.rosterController.clear();model.closeSchedule()};idle();qa.logout()}
    private fun waitMarker(file:File,stage:String){val until=System.currentTimeMillis()+90_000;while(file.readText().trim()!=stage && System.currentTimeMillis()<until)Thread.sleep(100);assertEquals(stage,file.readText().trim())}

    @Test fun employeePlansActualReferencePublishedHistoryAndExactSource(){
        assumeTrue(qa.args.getString("phase")=="employee");start();checkForecast(c.state.value!!.forecast!!,false);tag("planning-content").performScrollToNode(hasTestTag("planning-net"));shot("current-planned-separate");tag("planning-content").performScrollToNode(hasTestTag("planning-actual-status"));shot("current-actual-reference")
        openRun(checkPages=true);val run=c.state.value!!.run!!;checkForecast(run.forecast,true);assertFalse(run.canOpenPlan)
        cases["expectedMinRestMinutes"]?.let{assertEquals(it.jsonPrimitive.int,run.profileReference!!.definition.minRestMinutes);tag("planning-content").performScrollToNode(hasTestTag("planning-profile"));shot("saved-intershift-rest-distinct-from-breaks")}
        tag("planning-content").performScrollToNode(hasTestTag("planning-net"));shot("frozen-plan-current-actual")
        val choice=run.choices.single{it.id==value("sourceChoiceId")};assertEquals(value("personId"),choice.personId);assertNotNull(choice.exactSource)
        click("planning-source-${choice.id}");assertEquals(choice.exactSource!!.id,c.state.value!!.source!!.source.id);assertNull(c.state.value!!.source!!.reason);shot("exact-published-source")
        tag("planning-back").performClick();idle();assertEquals(run.forecast.plannedNetMinutes,c.state.value!!.run!!.forecast.plannedNetMinutes)
        cases["oldPublishedRunId"]?.jsonPrimitive?.content?.let{id->openRun(id);assertFalse(c.state.value!!.run!!.forecast.sourceCurrent!!);shot("old-published-source-changed")}
        compose.runOnIdle{c.clear();model.closeSchedule()};idle();val other=model.state.value.boot!!.companies.first{it.id!=value("companyId")};selectCompany(other.id);assertNull(c.state.value);selectCompany(value("companyId"));assertNull(c.state.value);finish()
    }
    @Test fun completeForemanReadsOnlyPersonalProjection(){
        assumeTrue(qa.args.getString("phase")=="foreman");start("reviewer");assertTrue(c.state.value!!.configuration!!.canReadTeam);checkForecast(c.state.value!!.forecast!!,false);shot("complete-scope-current")
        openRun();val value=c.state.value!!.run!!;assertFalse(value.canOpenPlan);assertTrue(value.choices.all{it.personId==value.personId});checkForecast(value.forecast,true);tag("planning-content").performScrollToNode(hasTestTag("planning-net"));shot("complete-scope-published");finish()
    }
    @Test fun incompleteScopeRejectsCompleteForecastAndExactPublishedRun(){
        assumeTrue(qa.args.getString("phase")=="restricted");start("restricted",true);assertTrue(c.state.value!!.unavailable);assertNull(c.state.value!!.forecast);assertNull(c.state.value!!.run);shot("partial-scope-rejected");dismiss()
        val error=runBlocking{runCatching{qa.api().planningPublishedRun(value("companyId"),value("personId"),value("publishedRunId"))}.exceptionOrNull()}
        assertTrue(error is ApiException && error.status in listOf(403,404))
        cases["restrictedSource"]?.jsonObject?.let { ref ->
            val denied=runBlocking{runCatching{qa.api().rosterSource(value("companyId"),value("personId"),ref.getValue("date").jsonPrimitive.content,ref.getValue("recordType").jsonPrimitive.content,ref.getValue("id").jsonPrimitive.content)}.exceptionOrNull()}
            assertTrue("API-assisted exact old C2 source must deny incomplete site scope",denied is ApiException && denied.status==404)
        }
        finish()
    }
    @Test fun actualTcpFailureClearsSnapshotAndExactReadRecovers(){
        assumeTrue(qa.args.getString("phase")=="network");start();openRun();val before=c.state.value!!.run!!;val marker=File(compose.activity.getExternalFilesDir(null),"qa-c3c-network-stage.txt")
        marker.writeText("ready");waitMarker(marker,"offline");tag("planning-refresh").performClick();idle(true);assertNull(c.state.value!!.run);assertNull(c.state.value!!.forecast);assertNotNull(c.state.value!!.error);shot("tcp-error-values-cleared")
        marker.writeText("failed");waitMarker(marker,"online");dismiss();tag("planning-refresh").performClick();idle();val after=c.state.value!!.run!!;assertEquals(before.id,after.id);assertEquals(before.forecast.plannedNetMinutes,after.forecast.plannedNetMinutes);assertTrue(after.forecast.actualUsage.observedAt>=before.forecast.actualUsage.observedAt);shot("exact-snapshot-restored");marker.writeText("passed");finish()
    }
    @Test fun revokedMembershipClearsPublishedPlanAndRestoredAccessReReads(){
        assumeTrue(qa.args.getString("phase")=="revoke");start("reviewer");openRun();val id=c.state.value!!.run!!.id;val marker=File(compose.activity.getExternalFilesDir(null),"qa-c3c-revoke-stage.txt")
        marker.writeText("ready");waitMarker(marker,"revoked");tag("planning-refresh").performClick();idle(true);assertTrue(c.state.value!!.unavailable);assertNull(c.state.value!!.run);assertNull(c.state.value!!.forecast);assertTrue(c.state.value!!.runs.items.isEmpty());shot("revoked-all-private-values-cleared")
        marker.writeText("failed");waitMarker(marker,"restored");dismiss();tag("planning-refresh").performClick();idle();assertEquals(id,c.state.value!!.run!!.id);shot("restored-fresh-exact-read");marker.writeText("passed");finish()
    }
}
