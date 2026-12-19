package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.data.*
import com.workpasshub.android.data.attendance.*
import com.workpasshub.android.ui.*
import com.workpasshub.android.ui.roster.*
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

/** Read-only native UI against the explicitly enabled local C2 fixture. No roster mutations. */
@RunWith(AndroidJUnit4::class)
class LiveRosterQaTest {
    @get:Rule val compose=createAndroidComposeRule<MainActivity>()
    private val qa by lazy{QaUi(compose)}
    private val model by lazy{compose.runOnIdle{ViewModelProvider(compose.activity)[WorkPassViewModel::class.java]}}
    private val c get()=model.rosterController
    private val cases by lazy{rosterJson.parseToJsonElement(File(compose.activity.getExternalFilesDir(null),"qa-c2-cases.json").readText()).jsonObject}
    private fun value(key:String)=cases.getValue(key).jsonPrimitive.content
    private fun expected(date:String)=rosterJson.decodeFromJsonElement<RosterDay>(cases.getValue("days").jsonObject.getValue(date))
    private fun tag(name:String)=compose.onNodeWithTag(name)
    private fun scroll(list:String,target:String){tag(list).performScrollToNode(hasTestTag(target))}
    private fun click(list:String,target:String){scroll(list,target);tag(target).performClick();idle()}
    private fun idle(allowError:Boolean=false){compose.waitUntil(100_000){!model.state.value.loading&&!model.state.value.busy&&c.state.value?.loading!=true&&model.attendanceController.state.value?.loading!=true};if(!allowError){assertNull(model.state.value.error);assertNull(c.state.value?.error);assertNull(model.attendanceController.state.value?.error)}}
    private fun screenshot(name:String){qa.screenshot("c2-${Locale.getDefault().language}-$name")}
    private fun start(role:String="employee"){
        assumeTrue(qa.args.getString("roster")=="true");assertEquals("seeded-by-real-http",value("status"));assertEquals(qa.arg("companyId"),value("companyId"))
        idle();if(model.state.value.boot!=null){compose.runOnIdle{c.clear();model.closeSchedule();model.closeAttendance()};idle();qa.logout()};qa.login(role);idle()
    }
    private fun schedule(){tag("home-list").performScrollToNode(hasText(qa.text(R.string.schedule_title)));qa.node(R.string.schedule_title).performClick();idle()}
    private fun month(month:String){val old=model.state.value.schedule!!.month;if(old!=month){tag("schedule-list").performScrollToNode(hasText(old));compose.onNodeWithText(old).performClick();qa.selectDate(LocalDate.parse("$month-01"));idle()}}
    private fun day(date:String){month(date.take(7));click("schedule-list","schedule-date-$date")}
    private fun roster(date:String){day(date);click("schedule-list","schedule-roster");assertEquals(date,c.state.value!!.day!!.businessDate);assertEquals(value("personId"),c.state.value!!.day!!.personId)}
    private fun backRoster(){tag("roster-back").performClick();idle()}
    private fun leaveRoster(){while(c.state.value!=null)backRoster()}
    private fun historical(id:String){click("roster-history","roster-history-$id")}

    @Test fun employeeSourcesExactHistoryAndCalculationResolver() {
        assumeTrue(qa.args.getString("phase")=="employee");start();schedule();tag("schedule-team").assertDoesNotExist()
        for((date,kind) in listOf("2026-11-02" to "site","2026-11-03" to "team","2026-11-04" to "person","2026-11-05" to "day_override")){
            roster(date);val current=c.state.value!!.day!!;val saved=expected(date)
            assertEquals("scheduled",current.scheduleSource.status);assertEquals(kind,current.scheduleSource.selected!!.kind)
            assertEquals(saved.scheduleSource.selected!!.id,current.scheduleSource.selected!!.id);assertEquals(saved.rule,current.rule)
            scroll("roster-day","roster-summary");screenshot("source-$kind")
            click("roster-day","roster-open-selected");assertEquals(current.scheduleSource.selected!!.id,c.state.value!!.source!!.source.id);assertEquals(value("personId"),c.state.value!!.source!!.personId)
            assertNull(c.state.value!!.source!!.reason);tag("roster-source-detail").assertExists();screenshot("exact-$kind");backRoster();leaveRoster()
        }
        roster("2026-11-06");assertEquals("unassigned",c.state.value!!.day!!.scheduleSource.status);assertEquals("explicit",c.state.value!!.day!!.scheduleSource.unassignedReason);assertNull(c.state.value!!.day!!.rule);screenshot("explicit-unassigned");leaveRoster()
        roster("2026-11-12");assertEquals("no_source",c.state.value!!.day!!.scheduleSource.unassignedReason);assertTrue(c.state.value!!.day!!.dayControl.locked);assertNull(c.state.value!!.day!!.dayControl.reason);assertFalse(c.state.value!!.day!!.dayControl.canUnlock);scroll("roster-day","roster-lock");tag("roster-lock").assertTextEquals(rt("Schedule day locked","排班日期已锁定"));screenshot("locked-unassigned");leaveRoster()
        roster(value("protectionDate"));assertTrue(c.state.value!!.day!!.dayControl.protectionCodes.contains("attendance_adopted"));screenshot("adopted-protection");leaveRoster()

        roster("2026-11-04");click("roster-day","roster-open-history");assertEquals(22,c.state.value!!.history.total);assertEquals(20,c.state.value!!.history.items.size)
        click("roster-history","roster-history-next");assertEquals(2,c.state.value!!.history.page);assertEquals(2,c.state.value!!.history.items.size);assertTrue(c.state.value!!.history.items.any{it.id==value("oldSnapshotId")});screenshot("history-page-two")
        historical(value("oldSnapshotId"));val old=c.state.value!!.snapshot!!;assertEquals("site",old.preview.source.scheduleSource!!.selected!!.kind);assertEquals("manual_simulation",old.preview.source.kind)
        tag("roster-snapshot").performScrollToNode(hasTestTag("roster-summary"));screenshot("old-site-simulation")
        backRoster();assertEquals(2,c.state.value!!.history.page);backRoster();click("roster-day","roster-latest-snapshot");assertEquals(value("currentSnapshotId"),c.state.value!!.snapshot!!.id);assertEquals("person",c.state.value!!.snapshot!!.preview.source.scheduleSource!!.selected!!.kind);screenshot("current-person-simulation");leaveRoster()

        day("2026-11-03");click("schedule-list","schedule-simulate");click("schedule-simulation-list","schedule-use-plan");click("schedule-simulation-list","schedule-calculate")
        val simulated=model.state.value.schedule!!.preview!!;assertEquals("team",simulated.source.scheduleSource!!.selected!!.kind);assertEquals(expected("2026-11-03").scheduleSource.selected!!.id,simulated.source.scheduleSource!!.selected!!.id);assertEquals(expected("2026-11-03").rule,simulated.effectiveRosterRule());assertEquals(480,simulated.plannedMinutes)
        tag("schedule-simulation-list").performScrollToNode(hasTestTag("roster-summary"));screenshot("simulation-team-source");tag("schedule-back").performClick();idle();tag("schedule-back").performClick();idle()

        val attendanceTitle=attendanceText("Attendance · clock / break / corrections","原始考勤 · 打卡 / 休息 / 补卡")
        tag("home-list").performScrollToNode(hasText(attendanceTitle));compose.onNodeWithText(attendanceTitle).performClick();idle();tag("attendance-tab-days").performClick();idle()
        val date=value("actualCalculationDate")
        while(model.attendanceController.state.value!!.month!=date.take(7)){compose.onNodeWithText(if(model.attendanceController.state.value!!.month>date.take(7))"‹"else"›").performClick();idle()}
        click("attendance-days","attendance-day-$date");click("attendance-day-detail","attendance-saved-calculation")
        val actual=model.attendanceController.state.value!!.calculation!!;assertEquals(value("currentCalculationId"),actual.getValue("id").jsonPrimitive.content);assertTrue(actual.getValue("sourceCurrent").jsonPrimitive.boolean);assertFalse(actual.getValue("canCreateDrafts").jsonPrimitive.boolean)
        assertEquals("team",attendanceSchedulePreview(actual).source.scheduleSource!!.selected!!.kind)
        tag("attendance-day-detail").performScrollToNode(hasTestTag("schedule-preview"));screenshot("reopen-current-actual")
        click("attendance-day-detail","attendance-calculate");val live=model.attendanceController.state.value!!.calculation!!;val actualPreview=attendanceSchedulePreview(live)
        assertEquals(expected(date).scheduleSource.selected!!.id,actualPreview.source.scheduleSource!!.selected!!.id);assertEquals(expected(date).rule,actualPreview.effectiveRosterRule());assertEquals("attendance_evidence",actualPreview.source.kind);assertEquals(480,actualPreview.plannedMinutes)
        val manual=runBlocking{qa.api().schedulePreview(qa.arg("companyId"),ScheduleDraft(value("personId"),date,listOf(ScheduleInterval(540,1080))))}
        assertEquals(actualPreview.source.scheduleSource,manual.source.scheduleSource);assertEquals(expected(date).scheduleSource.selected!!.id,manual.source.scheduleSource!!.selected!!.id)
        click("attendance-day-detail","attendance-roster");click("roster-day","roster-open-history");historical(value("oldCalculationId"));val historical=c.state.value!!.calculation!!
        assertFalse(historical.getValue("sourceCurrent").jsonPrimitive.boolean);assertFalse(historical.getValue("canCreateDrafts").jsonPrimitive.boolean);assertEquals("site",attendanceSchedulePreview(historical).source.scheduleSource!!.selected!!.kind)
        tag("roster-calculation").performScrollToNode(hasText(rt("Source evidence changed. Recalculate before creating new drafts.","来源证据已变化，生成新草稿前需重新计算。")));screenshot("stale-site-calculation")
        backRoster();historical(value("currentCalculationId"));assertTrue(c.state.value!!.calculation!!.getValue("sourceCurrent").jsonPrimitive.boolean);assertEquals("team",attendanceSchedulePreview(c.state.value!!.calculation!!).source.scheduleSource!!.selected!!.kind);screenshot("current-team-calculation");leaveRoster()
        compose.runOnIdle{model.attendanceController.backDetail();model.closeAttendance()};idle();qa.logout()
    }

    @Test fun foremanCrossNightScopeAndCompanyIsolation() {
        assumeTrue(qa.args.getString("phase")=="foreman");start("reviewer");schedule();month("2026-10");click("schedule-list","schedule-team");click("schedule-list","schedule-person")
        val person=runBlocking{qa.api().schedulePeople(qa.arg("companyId"),"2026-10").items.single{it.id==value("restrictedPersonId")}}
        compose.onNodeWithText("${person.name} · ${person.personCode}").performClick();idle();day("2026-10-31")
        assertEquals("outside_scope",model.state.value.schedule!!.selectedDay!!.status);assertNull(model.state.value.schedule!!.selectedDay!!.rule);tag("schedule-list").performScrollToNode(hasText(qa.text(R.string.schedule_outside_scope)));qa.node(R.string.schedule_outside_scope).assertIsDisplayed();tag("schedule-roster").assertDoesNotExist();tag("schedule-simulate").assertDoesNotExist();screenshot("foreman-next-day-denied")
        runBlocking { try { qa.api().rosterDay(qa.arg("companyId"),value("restrictedPersonId"),"2026-10-31");fail("Current overnight rule must require next-day access") } catch(error:ApiException) { assertTrue("Current overnight record must be denied or hidden",error.status in listOf(403,404)) } }
        click("schedule-list","schedule-history");assertTrue(c.state.value!!.history.items.any{it.id==value("restrictedOldSnapshotId")})
        historical(value("restrictedOldSnapshotId"));assertEquals(value("restrictedPersonId"),c.state.value!!.snapshot!!.personId);assertEquals(480,c.state.value!!.snapshot!!.preview.plannedMinutes)
        assertTrue(c.state.value!!.snapshot!!.preview.effectiveRosterRule()!!.endMinute!!<=1440);screenshot("foreman-old-day-history-readable");leaveRoster()
        click("schedule-list","schedule-person");val own=runBlocking{qa.api().schedulePeople(qa.arg("companyId"),"2026-10").items.single{it.id==value("personId")}};compose.onNodeWithText("${own.name} · ${own.personCode}").performClick();idle();day("2026-10-31")
        assertEquals("scheduled",model.state.value.schedule!!.selectedDay!!.status);assertEquals(1320,model.state.value.schedule!!.selectedDay!!.rule!!.startMinute);assertEquals(1800,model.state.value.schedule!!.selectedDay!!.rule!!.endMinute)
        click("schedule-list","schedule-roster");assertEquals(listOf("2026-10-31","2026-11-01"),c.state.value!!.day!!.actualDates);scroll("roster-day","roster-rule-interval");screenshot("foreman-authorized-night");leaveRoster()
        click("schedule-list","schedule-simulate");click("schedule-simulation-list","schedule-use-plan");click("schedule-simulation-list","schedule-calculate")
        val result=model.state.value.schedule!!.preview!!;assertTrue(result.calendar.any{it.date=="2026-11-01"&&it.holiday});assertTrue(result.buckets!!.publicHolidayMinutes>0);assertEquals(450,result.plannedMinutes);val holiday=hasText("2026-11-01",substring=true) and hasText(qa.text(R.string.schedule_holiday),substring=true);tag("schedule-simulation-list").performScrollToNode(holiday);compose.onNode(holiday).assertIsDisplayed();screenshot("night-next-day-public-holiday")
        tag("schedule-back").performClick();idle();tag("schedule-back").performClick();idle()
        val other=runBlocking{qa.api().bootstrap(qa.arg("companyId")).companies.first{it.id!=qa.arg("companyId")}}
        qa.selectCompany(other.name);assertNull(c.state.value);assertNull(model.state.value.schedule);qa.selectCompany(qa.arg("companyName"));assertNull(c.state.value);screenshot("company-isolation");qa.logout()
    }

    @Test fun actualTransportFailureClearsSourceAndRestoresSameTarget() {
        assumeTrue(qa.args.getString("phase")=="network");start();schedule();roster("2026-11-04");click("roster-day","roster-latest-snapshot");assertEquals(value("currentSnapshotId"),c.state.value!!.snapshot!!.id)
        val marker=File(compose.activity.getExternalFilesDir(null),"qa-c2-network-stage.txt")
        fun waitForStage(stage:String){val until=System.currentTimeMillis()+60_000;while(marker.readText().trim()!=stage&&System.currentTimeMillis()<until)Thread.sleep(100);assertEquals(stage,marker.readText().trim())}
        marker.writeText("ready");waitForStage("offline")
        tag("roster-refresh").performClick();idle(allowError=true);assertNull(c.state.value!!.snapshot);assertNotNull(c.state.value!!.error);screenshot("network-unreachable")
        marker.writeText("failed");waitForStage("online");compose.onNodeWithText(rt("OK","确定")).performClick();tag("roster-refresh").performClick();idle()
        assertEquals(value("currentSnapshotId"),c.state.value!!.snapshot!!.id);assertEquals("person",c.state.value!!.snapshot!!.preview.source.scheduleSource!!.selected!!.kind);screenshot("network-restored");marker.writeText("passed");leaveRoster();tag("schedule-back").performClick();idle();qa.logout()
    }
}
