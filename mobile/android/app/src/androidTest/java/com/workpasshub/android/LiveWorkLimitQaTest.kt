package com.workpasshub.android

import com.workpasshub.android.i18n.inlineText

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.data.*
import com.workpasshub.android.data.attendance.payloadHash
import com.workpasshub.android.data.worklimit.*
import com.workpasshub.android.data.timebatch.*
import com.workpasshub.android.ui.*
import com.workpasshub.android.ui.worklimit.*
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

/** Explicit local synthetic C3 fixtures only. HR decisions happen through a separate authorized session. */
@RunWith(AndroidJUnit4::class)
class LiveWorkLimitQaTest {
    @get:Rule val compose=createAndroidComposeRule<MainActivity>()
    private val qa by lazy{QaUi(compose)}
    private val model by lazy{compose.runOnIdle{ViewModelProvider(compose.activity)[WorkPassViewModel::class.java]}}
    private val c get()=model.workLimitController
    private val root by lazy{limitJson.parseToJsonElement(File(compose.activity.getExternalFilesDir(null),"qa-c3-cases.json").readText()).jsonObject}
    private val scenario get()=qa.arg("scenario")
    private val case get()=root.getValue("cases").jsonObject.getValue(scenario).jsonObject
    private val proof get()=File(compose.activity.getExternalFilesDir(null),"qa-c3-$scenario-${Locale.getDefault().language}-proof.json")
    private fun text(key:String)=case.getValue(key).jsonPrimitive.content
    private fun tag(name:String)=compose.onNodeWithTag(name)
    private fun scroll(list:String,target:String){tag(list).performScrollToNode(hasTestTag(target))}
    private fun click(list:String,target:String){scroll(list,target);tag(target).performClick();idle()}
    private fun idle(allowError:Boolean=false){compose.waitUntil(100_000){!model.state.value.loading&&!model.state.value.busy&&c.state.value?.loading!=true&&model.batchController.state.value?.loading!=true&&model.attendanceController.state.value?.loading!=true};if(!allowError){assertNull(model.state.value.error);assertNull(c.state.value?.error);assertNull(model.batchController.state.value?.error);assertNull(model.attendanceController.state.value?.error)}}
    private fun shot(name:String){qa.screenshot("c3-$scenario-${Locale.getDefault().language}-$name")}
    private fun start(role:String=case["role"]?.jsonPrimitive?.content ?: "reviewer"){
        assumeTrue(qa.args.getString("workLimits")=="true");assertEquals("seeded-by-real-http",root.getValue("status").jsonPrimitive.content);assertEquals(qa.arg("companyId"),root.getValue("companyId").jsonPrimitive.content)
        idle();if(model.state.value.boot!=null&&model.state.value.boot!!.user.email!=qa.arg("${role}Email")){compose.runOnIdle{c.clear();model.batchController.clear();model.closeAttendance()};idle();qa.logout()}
        if(model.state.value.boot==null)qa.login(role)else{compose.runOnIdle{c.clear();model.batchController.clear();model.closeAttendance()};idle();qa.selectCompany(qa.arg("companyName"))}
        assertEquals(qa.arg("companyId"),model.state.value.boot!!.company!!.id)
    }
    private fun timesheet(id:String,date:String){
        qa.nav("time");idle()
        if(model.state.value.month!=date.take(7)){tag("time-list").performScrollToNode(hasText(model.state.value.month));compose.onNodeWithText(model.state.value.month).performClick();qa.selectDate(LocalDate.parse(date));idle()}
        var pages=0
        while(model.state.value.timePage.items.none{it.id==id}&&model.state.value.timePage.items.size<model.state.value.timePage.total&&pages++<10){qa.node(R.string.load_more).performScrollTo().performClick();idle()}
        assertTrue("Seeded exact timesheet must be reachable through the authorized list",model.state.value.timePage.items.any{it.id==id})
        scroll("time-list","time-$id")
    }
    private fun requestList(){qa.nav("time");click("time-list","time-limit-requests")}
    private fun readProof()=limitJson.parseToJsonElement(proof.readText()).jsonObject
    private fun saveProof(){val s=c.state.value!!;val e=s.exception!!;proof.writeText(buildJsonObject{put("companyId",qa.arg("companyId"));put("scenario",scenario);put("evaluationId",e.evaluationId);put("exceptionId",e.id);put("operationHash",payloadHash(limitJson.encodeToJsonElement(e.evaluation.operation).toString().toByteArray()));put("inputFingerprint",e.evaluation.inputFingerprint);put("sourceFingerprint",e.evaluation.sourceFingerprint);put("targets",JsonArray(e.evaluation.targets.map{JsonPrimitive(it.timesheetId)}))}.toString())}
    private fun openSavedException(){val id=readProof().getValue("exceptionId").jsonPrimitive.content;requestList();var pages=0;while(c.state.value!!.requests.items.none{it.id==id}&&c.state.value!!.requests.page*c.state.value!!.requests.pageSize<c.state.value!!.requests.total&&pages++<10){compose.onNodeWithText(inlineText(R.string.inline_next_f9809aea)).performScrollTo().performClick();idle()};click("limit-requests","limit-exception-$id");assertEquals(id,c.state.value!!.exception!!.id)}
    private fun evaluateAndRequest(){
        click("limit-operation","limit-preview");val p=c.state.value!!.preview!!;assertEquals("blocked",p.status);assertTrue(p.assessments.any{it.outcome=="blocked"&&it.worsening})
        case["expectedPreviousMinutes"]?.jsonPrimitive?.int?.let{expected->assertEquals(expected,p.assessments.first{it.outcome=="blocked"}.previousMinutes)}
        case["expectedProposedMinutes"]?.jsonPrimitive?.int?.let{expected->assertEquals(expected,p.assessments.first{it.outcome=="blocked"}.proposedMinutes)}
        shot("blocked-evaluation");click("limit-operation","limit-create-evaluation");assertNotNull(c.state.value!!.evaluation);assertNull(c.state.value!!.exception)
        if(c.state.value!!.operation!!.action.startsWith("time.")&&model.state.value.timeDraft==null){val evaluationId=c.state.value!!.evaluation!!.id;tag("limit-back").performClick();idle();requestList();click("limit-requests","limit-tab-evaluations");assertNull(c.state.value!!.evaluation);click("limit-requests","limit-evaluation-$evaluationId");assertEquals(evaluationId,c.state.value!!.evaluation!!.id);shot("saved-evaluation-reopened")}
        scroll("limit-operation","limit-request-reason");tag("limit-request-reason").performTextReplacement("C3 local learning exception $scenario ${Locale.getDefault().language}")
        click("limit-operation","limit-request-exception");assertEquals("pending",c.state.value!!.exception!!.status);assertFalse(c.state.value!!.exception!!.mayExecute(c.state.value!!.identity.userId));tag("limit-execute").assertDoesNotExist();saveProof();shot("pending-independent-review")
    }
    @Test fun employeeUsageAndNoExceptionAuthority(){
        assumeTrue(qa.args.getString("phase")=="usage");start("employee");timesheet(text("timesheetId"),text("date"));tag("time-limit-requests").assertDoesNotExist();click("time-list","time-limits-${text("timesheetId")}")
        val u=c.state.value!!.usage!!;assertEquals(text("timesheetId"),u.timesheetId);assertEquals(text("policyStatus"),u.status);if(u.status=="not_configured"){assertNull(u.policy);assertTrue(u.windows.isEmpty());tag("limit-status").assertTextEquals(limitLabel("not_configured"))}
        case["expectedCurrentMinutes"]?.jsonPrimitive?.int?.let{expected->assertEquals(expected,u.windows.single{it.window==text("window")&&it.metric==text("metric")}.currentMinutes)}
        assertNull(c.state.value!!.evaluation);tag("limit-create-evaluation").assertDoesNotExist();tag("limit-request-exception").assertDoesNotExist();shot("usage-read-only")
        tag("limit-back").performClick();idle();val other=runBlocking{qa.api().bootstrap(qa.arg("companyId")).companies.first{it.id!=qa.arg("companyId")}};qa.selectCompany(other.name);assertNull(c.state.value);qa.selectCompany(qa.arg("companyName"));assertNull(c.state.value);qa.logout()
    }
    @Test fun originalSingleBlockedThenExplicitExceptionRequest(){
        assumeTrue(qa.args.getString("phase")=="single-request");start();val id=text("timesheetId");timesheet(id,text("date"));scroll("time-list","time-${text("action")}-$id");tag("time-${text("action")}-$id").performClick();qa.node(R.string.ok).performClick();idle(allowError=true)
        assertEquals("work_limit_exceeded",c.state.value!!.error);assertNull(c.state.value!!.pending);assertNull(c.state.value!!.evaluation);assertNull(c.state.value!!.executionResult);shot("original-blocked")
        compose.onNodeWithText(inlineText(R.string.inline_ok_3215dae8)).performClick();evaluateAndRequest();tag("limit-back").performClick();idle();qa.logout()
    }
    @Test fun approvedExactOperationExecutesAndReadsResult(){
        assumeTrue(qa.args.getString("phase")=="execute");start();openSavedException();val saved=readProof();val e=c.state.value!!.exception!!;assertEquals("approved",e.status);assertTrue(e.mayExecute(c.state.value!!.identity.userId));assertEquals(saved.getValue("operationHash").jsonPrimitive.content,payloadHash(limitJson.encodeToJsonElement(e.evaluation.operation).toString().toByteArray()));shot("approved-not-yet-executed")
        click("limit-operation","limit-execute");tag("limit-confirm-execute").performClick();idle();assertEquals("consumed",c.state.value!!.exception!!.status);assertNotNull(c.state.value!!.executionResult);assertNull(c.state.value!!.pending);tag("limit-execute").assertDoesNotExist();shot("original-confirmed")
        val ids=c.executedTargetIds();case["targetCount"]?.jsonPrimitive?.int?.let{assertEquals(it,ids.size)};runBlocking{ids.forEach{id->assertEquals(text("expectedFinalStatus"),qa.api().conflictTimesheet(qa.arg("companyId"),id)!!.status)}};val target=ids.first();click("limit-operation","limit-executed-$target");assertEquals(target,c.state.value!!.target!!.id);assertEquals(text("expectedFinalStatus"),c.state.value!!.target!!.status);shot("exact-updated-record");tag("limit-back").performClick();tag("limit-back").performClick();idle();qa.logout()
    }
    @Test fun pendingExceptionCanBeCancelledWithoutExecutingOriginal(){
        assumeTrue(qa.args.getString("phase")=="cancel");start();openSavedException();assertEquals("pending",c.state.value!!.exception!!.status);val old=readProof();scroll("limit-operation","limit-cancel-reason");tag("limit-cancel-reason").performTextReplacement("C3 local cancellation")
        click("limit-operation","limit-cancel");assertEquals("cancelled",c.state.value!!.exception!!.status);assertEquals(old.getValue("exceptionId").jsonPrimitive.content,c.state.value!!.exception!!.id);assertNull(c.state.value!!.executionResult);tag("limit-execute").assertDoesNotExist();shot("cancelled-without-execution");tag("limit-back").performClick();idle();qa.logout()
    }
    private fun pendingHashes(pending:PendingLimitRequest)=buildJsonObject{
        put("requestKeyHash",payloadHash(pending.requestKey.toByteArray()))
        put("forwardedBodyHash",payloadHash(buildJsonObject{put("companyId",pending.identity.companyId);put("action",pending.action);put("data",pending.data)}.toString().toByteArray()))
    }
    @Test fun authorizedCommandLosesResponseWithoutClaimingSuccess(){
        assumeTrue(qa.args.getString("phase")=="lose-response");start();openSavedException();assertTrue(c.state.value!!.exception!!.mayExecute(c.state.value!!.identity.userId))
        click("limit-operation","limit-execute");tag("limit-confirm-execute").performClick();idle(allowError=true)
        assertNotNull(c.state.value!!.error);assertNull(c.state.value!!.executionResult);val pending=c.state.value!!.pending!!
        assertEquals("api/hr/command",pending.endpoint);assertEquals("time."+text("action"),pending.action);assertTrue(pending.data.containsKey("workLimitAuthorization"))
        val saved=readProof();proof.writeText(JsonObject(saved+("unknownRequest" to pendingHashes(pending))).toString());shot("unknown-response-not-success")
        // The runner force-stops the process. Do not clear the pending request or log out here.
    }
    @Test fun processRestartRecoversSameAuthorizedRequestAndExactResult(){
        assumeTrue(qa.args.getString("phase")=="recover");start();requestList();val pending=c.state.value!!.pending!!;assertEquals(readProof().getValue("unknownRequest"),pendingHashes(pending));tag("limit-recover").assertExists();shot("pending-after-process-restart")
        tag("limit-recover").performClick();idle();assertNull(c.state.value!!.pending);assertNotNull(c.state.value!!.executionResult);assertEquals("consumed",c.state.value!!.exception!!.status);shot("original-result-recovered")
        val target=c.executedTargetIds().single();click("limit-operation","limit-executed-$target");assertEquals(target,c.state.value!!.target!!.id);assertEquals(text("expectedFinalStatus"),c.state.value!!.target!!.status)
        proof.writeText(JsonObject(readProof()+buildJsonObject{put("recovered",true);put("resultingIdHash",payloadHash(target.toByteArray()))}).toString());shot("recovered-exact-record")
        tag("limit-back").performClick();tag("limit-back").performClick();idle();qa.logout()
    }
    @Test fun realReadTransportFailureClearsCurrentAggregateAndRestoresExactUsage(){
        assumeTrue(qa.args.getString("phase")=="network");start("employee");timesheet(text("timesheetId"),text("date"));click("time-list","time-limits-${text("timesheetId")}");val original=c.state.value!!.usage!!
        val marker=File(compose.activity.getExternalFilesDir(null),"qa-c3-network-stage.txt")
        fun waitFor(stage:String){val until=System.currentTimeMillis()+60_000;while(marker.readText().trim()!=stage&&System.currentTimeMillis()<until)Thread.sleep(100);assertEquals(stage,marker.readText().trim())}
        marker.writeText("ready");waitFor("offline");tag("limit-refresh").performClick();idle(allowError=true);assertNotNull(c.state.value!!.error);assertNull(c.state.value!!.usage);shot("read-connection-closed")
        marker.writeText("failed");waitFor("online");compose.onNodeWithText(inlineText(R.string.inline_ok_3215dae8)).performClick();tag("limit-refresh").performClick();idle();assertEquals(original,c.state.value!!.usage);shot("exact-usage-restored");marker.writeText("passed");tag("limit-back").performClick();idle();qa.logout()
    }

    @Test fun batchBlockedUnitReevaluatesLatestVersionAndRequestsWholeUnit(){
        assumeTrue(qa.args.getString("phase")=="unit-request");start();qa.nav("time");click("time-list","time-open-batch");click("batch-list","batch-open-${text("batchId")}")
        val batch=model.batchController.state.value!!.batch!!;val unit=batch.units.single{it.id==text("unitId")};assertEquals(case.getValue("targetCount").jsonPrimitive.int,unit.includedCount)
        val stage=text("action");scroll("batch-detail","batch-unit-$stage-${unit.id}");tag("batch-unit-$stage-${unit.id}").performClick();compose.onNodeWithText(inlineText(R.string.inline_confirm_563fd5ab)).performClick();idle()
        val blocked=model.batchController.state.value!!.lastUnit!!;assertEquals("blocked",blocked.outcome);assertTrue(blocked.items.isEmpty());assertTrue(model.batchController.state.value!!.batch!!.version>batch.version);shot("whole-unit-blocked")
        compose.onNodeWithText(inlineText(R.string.inline_ok_3215dae8)).performClick();click("batch-detail","batch-limits-$stage-${unit.id}")
        assertEquals(model.batchController.state.value!!.batch!!.version,c.state.value!!.operation!!.data.getValue("version").jsonPrimitive.int);assertEquals(unit.id,c.state.value!!.operation!!.data.getValue("unitId").jsonPrimitive.content)
        evaluateAndRequest();assertEquals(unit.includedCount,c.state.value!!.exception!!.evaluation.targets.size);tag("limit-back").performClick();compose.runOnIdle{model.batchController.clear()};idle();qa.logout()
    }
    @Test fun attendanceSavedCalculationKeepsEvidenceWhenDraftGenerationIsBlocked(){
        assumeTrue(qa.args.getString("phase")=="attendance-request");start();val title=inlineText(R.string.inline_attendance_clock_break_corrections_95be0442)
        tag("home-list").performScrollToNode(hasText(title));compose.onNodeWithText(title).performClick();idle();tag("attendance-tab-days").performClick();idle()
        val date=text("date");while(model.attendanceController.state.value!!.month!=date.take(7)){compose.onNodeWithText(if(model.attendanceController.state.value!!.month>date.take(7))"‹"else"›").performClick();idle()}
        if(model.attendanceController.state.value!!.personId!=text("personId")){compose.onNodeWithText(inlineText(R.string.inline_choose_9c299238)).performClick();val person=model.attendanceController.state.value!!.people.items.single{it.id==text("personId")};compose.onNodeWithText("${person.name} · ${person.personCode}").performClick();idle()}
        click("attendance-days","attendance-day-$date");click("attendance-day-detail","attendance-saved-calculation");val before=model.attendanceController.state.value!!.calculation!!;assertEquals(text("calculationId"),before.getValue("id").jsonPrimitive.content);assertTrue(before.getValue("canCreateDrafts").jsonPrimitive.boolean)
        tag("attendance-day-detail").performScrollToNode(hasText(inlineText(R.string.inline_create_timesheet_drafts_b056ae50)));compose.onNodeWithText(inlineText(R.string.inline_create_timesheet_drafts_b056ae50)).performClick();idle(allowError=true)
        assertEquals("work_limit_exceeded",c.state.value!!.error);assertEquals(before,model.attendanceController.state.value!!.calculation);assertNull(c.state.value!!.executionResult);shot("calculation-preserved-on-block")
        compose.onNodeWithText(inlineText(R.string.inline_ok_3215dae8)).performClick();evaluateAndRequest();assertEquals("attendance.drafts.create",c.state.value!!.exception!!.evaluation.operation.action);assertEquals(text("calculationId"),c.state.value!!.exception!!.evaluation.operation.data.getValue("calculationId").jsonPrimitive.content)
        tag("limit-back").performClick();compose.runOnIdle{model.closeAttendance()};idle();qa.logout()
    }
    @Test fun successfulWarningIsAConfirmedOperationAndNeverAutoRetried(){
        assumeTrue(qa.args.getString("phase")=="warning");start();val id=text("timesheetId");timesheet(id,text("date"));scroll("time-list","time-${text("action")}-$id");tag("time-${text("action")}-$id").performClick();qa.node(R.string.ok).performClick();idle()
        assertEquals("limit_operation_warning",c.state.value!!.message);assertTrue(c.state.value!!.warnings.isNotEmpty());assertNull(c.state.value!!.pending);assertEquals(id,c.executedTargetIds().single());tag("limit-refresh").assertIsNotEnabled();shot("completed-warning-not-failure")
        click("limit-operation","limit-executed-$id");assertEquals(text("expectedFinalStatus"),c.state.value!!.target!!.status);shot("warning-result-confirmed");tag("limit-back").performClick();tag("limit-back").performClick();idle();qa.logout()
    }

}
