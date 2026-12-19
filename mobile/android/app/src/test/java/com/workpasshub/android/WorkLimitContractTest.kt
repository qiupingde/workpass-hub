package com.workpasshub.android

import com.workpasshub.android.data.*
import com.workpasshub.android.data.worklimit.*
import com.workpasshub.android.ui.worklimit.*
import kotlinx.coroutines.*
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.*
import okhttp3.CookieJar
import okhttp3.mockwebserver.*
import org.junit.Assert.*
import org.junit.Test
import java.net.InetAddress
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.TimeUnit

/** Pure protocol and state tests against loopback synthetic data. No production accounts. */
class WorkLimitContractTest {
    @get:org.junit.Rule val localizedResources = InlineXmlResourcesRule()

    private fun boot(user:String="u",person:String="p",permissions:List<String> = listOf("time.write","time.read"))=Bootstrap(User(user),company=Company("c","Learning company"),membership=Membership("m","foreman",person),permissions=permissions)
    private val operation=LimitOperation("time.submit",buildJsonObject{put("id","time");put("version",2)})
    private val policy=LimitPolicy("policy",3,2,"Explicit learning limit","published",true,LimitPolicySpec("submit",1,listOf(LimitRule("week","work_minutes",480,"block"))),1,2)
    private val snapshot=LimitSnapshot("time","p","2026-10-23",60,0,"draft")
    private fun preview(op:LimitOperation=operation)=LimitPreview("c","Asia/Singapore","blocked",policy,listOf("submitted","approved"),op,"input-hash",listOf(LimitTarget("time","p","Learning worker","current-site","2026-10-23",2,snapshot,snapshot.copy(status="submitted"))),listOf(LimitAssessment("p","Learning worker","week","work_minutes","2026-10-19","2026-10-25",480,"block",60,480,540,60,true,"blocked")),3,true)
    private fun evaluation(op:LimitOperation=operation):LimitEvaluation {val p=preview(op);return LimitEvaluation(p.companyId,p.timezone,p.status,p.policy,p.countedStatuses,p.operation,p.inputFingerprint,p.targets,p.assessments,p.evaluatedAt,p.canCreateEvaluation,"eval",4,"source-hash",true,true,null)}
    private fun exception(op:LimitOperation=operation,status:String="approved")=LimitException("exception",2,"eval",status,true,"u","Learning requester","Learning request",null,"other-reviewer",5,6,null,false,status=="pending",status=="approved",evaluation(op),if(status=="approved")LimitAuthorization("eval","exception")else null)
    private val row=Timesheet("time","p","current-site","2026-10-23",version=2)
    private class MemoryJournal:LimitJournal {
        val values=mutableMapOf<LimitIdentity,PendingLimitRequest>()
        override fun read(identity:LimitIdentity)=values[identity]
        override fun write(request:PendingLimitRequest){check(values[request.identity]==null||values[request.identity]==request);values[request.identity]=request}
        override fun clear(request:PendingLimitRequest){check(values[request.identity]==request);values.remove(request.identity)}
    }
    private inner class Backend:Dispatcher() {
        val writes=CopyOnWriteArrayList<JsonObject>()
        val reads=CopyOnWriteArrayList<String>()
        val receipts=mutableMapOf<String,Pair<String,JsonObject>>()
        var op=operation
        var dropAction:String?=null
        var receiptFound=true
        var denyView:String?=null
        var readStatus=403
        var writeStatus=200
        var malformedWrite=false
        var brokenEvaluationOnce=false
        var wrongUsage=false
        var exceptionStatus="approved"
        var unitBlocked=false
        var warnings=false
        var commits=0
        fun ok(value:JsonElement)=MockResponse().setBody(buildJsonObject{put("code",0);put("data",value)}.toString())
        fun error(status:Int)=MockResponse().setResponseCode(status).setBody("""{"code":-1,"message":"Learning access or source changed","reasonCode":"work_limit_source_changed"}""")
        override fun dispatch(request:RecordedRequest):MockResponse {
            if(request.method=="POST") {
                val body=limitJson.parseToJsonElement(request.body.readUtf8()).jsonObject;writes+=body
                val action=body.getValue("action").jsonPrimitive.content
                val data=body.getValue("data").jsonObject
                if(action=="preview") {op=limitJson.decodeFromJsonElement(data.getValue("operation"));return ok(limitJson.encodeToJsonElement(preview(op)))}
                if(malformedWrite)return MockResponse().setResponseCode(409).setBody("{malformed")
                if(writeStatus!=200)return error(writeStatus)
                val key=data.getValue("idempotencyKey").jsonPrimitive.content
                val old=receipts[key]
                var result=old?.second ?: when(action) {
                    "evaluation.create"->{op=limitJson.decodeFromJsonElement(data.getValue("operation"));limitJson.encodeToJsonElement(LimitMutation("eval",1)).jsonObject}
                    "exception.request"->{exceptionStatus="pending";limitJson.encodeToJsonElement(LimitMutation("exception",1)).jsonObject}
                    "exception.cancel"->{exceptionStatus="cancelled";limitJson.encodeToJsonElement(LimitMutation("exception",3)).jsonObject}
                    "unit.submit"->buildJsonObject{put("id","batch");put("version",2);put("unitId","unit");put("stage","submit");put("outcome",if(unitBlocked)"blocked"else"committed");put("items",JsonArray(emptyList()));put("issues",JsonArray(emptyList()))}
                    else->{commits++;exceptionStatus="consumed";buildJsonObject{put("id","time")}}
                }
                if(warnings && action.startsWith("time."))result=JsonObject(result+("workLimitWarnings" to limitJson.encodeToJsonElement(listOf(LimitWarning("p","week","work_minutes","2026-10-19","2026-10-25",480,480,540,60)))))
                receipts[key]=action to result
                if(dropAction==action){dropAction=null;return MockResponse().setSocketPolicy(SocketPolicy.NO_RESPONSE)}
                return ok(result)
            }
            val view=request.requestUrl!!.queryParameter("view").orEmpty();reads+=view
            if(denyView==view)return error(readStatus)
            if(view=="evaluation"&&brokenEvaluationOnce){brokenEvaluationOnce=false;return error(503)}
            return when(view) {
                "configuration"->ok(limitJson.encodeToJsonElement(LimitConfiguration("c","u","p","Asia/Singapore","configured",policy,false,false,true,LimitBounds(6,10,20))))
                "usage"->ok(limitJson.encodeToJsonElement(LimitUsage(if(wrongUsage)"another-company"else"c","time","p","Asia/Singapore","configured",policy,listOf("submitted","approved"),listOf(LimitUsageWindow("week","work_minutes","2026-10-19","2026-10-25",480,"block",540,60)))))
                "evaluation"->ok(limitJson.encodeToJsonElement(evaluation(op)))
                "exception"->ok(limitJson.encodeToJsonElement(exception(op,exceptionStatus)))
                "evaluations"->ok(limitJson.encodeToJsonElement(Page(items=listOf(LimitEvaluationSummary("eval","time.submit","blocked",5,"Learning requester",1,listOf(LimitSummaryPerson("p","Learning worker")))),total=1)))
                "exceptions"->ok(limitJson.encodeToJsonElement(Page(items=listOf(LimitExceptionSummary("exception","eval",2,"time.submit","approved",5,"Learning requester",1,listOf(LimitSummaryPerson("p","Learning worker")))),total=1)))
                "receipt"->{val r=receipts[request.requestUrl!!.queryParameter("requestKey")];ok(buildJsonObject{put("found",receiptFound&&r!=null);if(receiptFound&&r!=null){put("action",r.first);put("result",r.second)}})}
                else->error(404)
            }
        }
    }
    private inner class Harness(scope:CoroutineScope,val web:MockWebServer,val backend:Backend,val journal:MemoryJournal=MemoryJournal()) {
        var boot=boot()
        var denied=0;var unauthorized=0;var committed=0
        val api=WorkPassApi("http://127.0.0.1:${web.port}/",CookieJar.NO_COOKIES)
        val c=WorkLimitController(scope,{api},{boot},journal,{unauthorized++},{denied++},{_,_->committed++})
        suspend fun idle(){withTimeout(8000){while(c.state.value?.loading==true)delay(5)}}
    }
    private suspend fun withHarness(scope:CoroutineScope,block:suspend(Harness)->Unit) {
        MockWebServer().use{web->val backend=Backend();web.dispatcher=backend;web.start(InetAddress.getByName("127.0.0.1"),0);val h=Harness(scope,web,backend);try{block(h)}finally{h.c.clear()}}
    }
    @Test fun usageHasNoOtherSiteDetailsAndUnknownIsNotZero() {
        val value=limitJson.decodeFromString<LimitUsage>("""{"companyId":"c","timesheetId":"time","personId":"p","timezone":"Asia/Singapore","status":"not_configured","policy":null,"countedStatuses":[],"windows":[],"futureField":true}""")
        assertEquals("not_configured",value.status);assertNull(value.policy);assertTrue(value.windows.isEmpty())
        assertFalse(limitJson.encodeToString(value).contains("sourceId"))
        assertFalse(limitLabel("internal_private_detail").contains("internal_private_detail"))
    }
    @Test fun operationStripsTransportFieldsWithoutChangingBusinessInput() {
        val original=buildJsonObject {put("id","time");put("version",7);put("normalMinutes",17);put("idempotencyKey","old-key");put("workLimitAuthorization",buildJsonObject{put("exceptionId","old")})}
        val value=LimitOperation.from("time.save",original)
        assertEquals(17,value.data.getValue("normalMinutes").jsonPrimitive.int);assertFalse(value.data.containsKey("idempotencyKey"));assertFalse(value.data.containsKey("workLimitAuthorization"))
        assertEquals("api/hr/command",value.endpoint);assertEquals("time.save",value.endpointAction)
        val unit=LimitOperation.from("batch.unit.submit",value.data);assertEquals("api/hr/time-batches",unit.endpoint);assertEquals("unit.submit",unit.endpointAction)
        val actual=LimitOperation.from("attendance.drafts.create",value.data);assertEquals("api/hr/attendance",actual.endpoint);assertEquals("drafts.create",actual.endpointAction)
        assertTrue(runCatching {LimitOperation.from("exception.review",original)}.isFailure)
    }
    @Test fun exceptionApprovalDoesNotGrantUnrelatedOrStaleExecution() {
        val value=exception();assertTrue(value.mayExecute("u"));assertFalse(value.mayExecute("other"))
        assertFalse(value.copy(sourceCurrent=false).mayExecute("u"));assertFalse(value.copy(evaluation=value.evaluation.copy(sourceCurrent=false)).mayExecute("u"))
        assertFalse(value.copy(status="future_status").mayExecute("u"));assertFalse(value.copy(authorization=LimitAuthorization("other","exception")).mayExecute("u"));assertFalse(value.copy(canExecute=false).mayExecute("u"))
    }
    @Test fun identitySeparatesCompanyAccountBindingRoleAndPermissions() {
        val id=LimitIdentity.from("https://learning.example/",boot())!!
        val alternatives=listOf(id.copy(server="https://other.example/"),id.copy(userId="other"),id.copy(companyId="other"),id.copy(personId="rebound"),id.copy(membershipId="new-member"),id.copy(role="employee"),id.copy(permissions=listOf("time.read")))
        assertTrue(alternatives.all{it.scope!=id.scope});assertEquals(id.scope,id.copy(permissions=id.permissions.reversed()).scope)
    }
    @Test fun pendingOriginalPayloadSurvivesSerializationAndCannotUseAnExternalEndpoint() {
        val id=LimitIdentity.from("https://learning.example/",boot())!!
        val pending=PendingLimitRequest(id,"api/hr/command","time.submit",JsonObject(operation.data+("idempotencyKey" to JsonPrimitive("stable-key-001"))),1)
        assertEquals(pending,limitJson.decodeFromString<PendingLimitRequest>(limitJson.encodeToString(pending)))
        pending.validate();assertTrue(runCatching{pending.copy(endpoint="https://external.example/upload").validate()}.isFailure)
        val journal=MemoryJournal();journal.write(pending);assertTrue(runCatching{journal.write(pending.copy(data=buildJsonObject{put("idempotencyKey","stable-key-001");put("id","changed")}))}.isFailure)
    }
    @Test fun exactUsageCarriesOnlyAuthorizedTimesheetCompanyAndLocale()=runBlocking {
        withHarness(this){h->h.c.openUsage(row);h.idle();assertEquals(540,h.c.state.value!!.usage!!.windows.single().currentMinutes)
            val requests=List(2){h.web.takeRequest()};val usage=requests.last();assertEquals("time",usage.requestUrl!!.queryParameter("timesheetId"));assertEquals("c",usage.requestUrl!!.queryParameter("companyId"));assertNull(usage.requestUrl!!.queryParameter("siteId"));assertNull(usage.requestUrl!!.queryParameter("personId"));assertNotNull(usage.getHeader("X-Hr-Locale"))}
    }
    @Test fun mismatchedCompanyUsageIsNeverPublished()=runBlocking {
        withHarness(this){h->h.backend.wrongUsage=true;h.c.openUsage(row);h.idle();assertNull(h.c.state.value!!.usage);assertNotNull(h.c.state.value!!.error)}
    }
    @Test fun previewIsNonPersistentUntilExplicitEvaluationCreate()=runBlocking {
        withHarness(this){h->h.c.openOperation(operation);h.idle();assertNull(h.c.state.value!!.evaluation);assertEquals(listOf("preview"),h.backend.writes.map{it.getValue("action").jsonPrimitive.content});assertTrue(h.journal.values.isEmpty())
            h.c.createEvaluation();h.idle();assertEquals("eval",h.c.state.value!!.evaluation!!.id);assertEquals("time.submit",h.c.state.value!!.evaluation!!.operation.action);assertTrue(h.journal.values.isEmpty())}
    }
    @Test fun savedEvaluationReadFailureRetainsExactIdForRefreshWithoutSecondMutation()=runBlocking {
        withHarness(this){h->h.c.openOperation(operation);h.idle();h.backend.brokenEvaluationOnce=true;h.c.createEvaluation();h.idle();assertNull(h.c.state.value!!.evaluation);assertEquals("eval",h.c.state.value!!.evaluationId)
            h.c.refresh();h.idle();assertEquals("eval",h.c.state.value!!.evaluation!!.id);assertEquals(1,h.backend.writes.count{it.getValue("action").jsonPrimitive.content=="evaluation.create"})}
    }
    @Test fun requestReasonIsSentWithExactEvaluationAndNoApprovalCapability()=runBlocking {
        withHarness(this){h->h.c.openOperation(operation);h.idle();h.c.createEvaluation();h.idle();h.c.requestException("  Learning reason  ");h.idle();assertEquals("pending",h.c.state.value!!.exception!!.status)
            val body=h.backend.writes.last();assertEquals("exception.request",body.getValue("action").jsonPrimitive.content);val data=body.getValue("data").jsonObject;assertEquals("eval",data.getValue("evaluationId").jsonPrimitive.content);assertEquals("Learning reason",data.getValue("reason").jsonPrimitive.content);assertFalse(data.containsKey("decision"));assertEquals(0,h.committed)}
    }
    @Test fun authorizedRetryUsesFrozenOriginalDataAndNewExecutionKey()=runBlocking {
        withHarness(this){h->h.c.openRequests();h.idle();h.c.exception("exception");h.idle();h.c.executeAuthorized();h.idle();assertEquals("consumed",h.c.state.value!!.exception!!.status);assertEquals(1,h.committed)
            val body=h.backend.writes.single();assertEquals("time.submit",body.getValue("action").jsonPrimitive.content);val data=body.getValue("data").jsonObject;assertEquals(operation.data,JsonObject(data.filterKeys{it !in listOf("idempotencyKey","workLimitAuthorization")}));assertEquals("exception",data.getValue("workLimitAuthorization").jsonObject.getValue("exceptionId").jsonPrimitive.content);assertTrue(data.getValue("idempotencyKey").jsonPrimitive.content.length>=8)}
    }
    @Test fun blockedWholeUnitResponseIsKnownFailureNotCommittedOperation()=runBlocking {
        withHarness(this){h->h.backend.op=LimitOperation("batch.unit.submit",buildJsonObject{put("id","batch");put("version",1);put("unitId","unit");put("unitRevision",1);put("expectedInputHash","hash")});h.backend.unitBlocked=true
            h.c.openRequests();h.idle();h.c.exception("exception");h.idle();h.c.executeAuthorized();h.idle();assertEquals(0,h.committed);assertEquals("limit_unit_blocked",h.c.state.value!!.message);assertTrue(h.journal.values.isEmpty());assertEquals("approved",h.c.state.value!!.exception!!.status)}
    }
    @Test fun originalCommandWorksWithoutNewConfigurationOnOldServer()=runBlocking {
        withHarness(this){h->h.backend.denyView="configuration";h.backend.readStatus=404;h.c.openOperation(operation,execute=true);h.idle();assertEquals(1,h.committed);assertNull(h.c.state.value);assertTrue(h.backend.reads.isEmpty())}
    }
    @Test fun definitiveBusinessFailureClearsPendingButPreservesOperationForExplicitEvaluation()=runBlocking {
        withHarness(this){h->h.backend.writeStatus=409;h.c.openOperation(operation,execute=true);h.idle();assertEquals(operation,h.c.state.value!!.operation);assertNull(h.c.state.value!!.pending);assertTrue(h.journal.values.isEmpty());assertEquals(0,h.committed);assertEquals("source_changed",h.c.state.value!!.error)}
    }
    @Test fun serverSourceChangedReasonClearsStaleEvaluationBeforeExceptionRequest()=runBlocking {
        withHarness(this){h->h.c.openOperation(operation);h.idle();h.c.createEvaluation();h.idle();assertNotNull(h.c.state.value!!.evaluation)
            h.backend.writeStatus=409;h.c.requestException("Learning reason");h.idle()
            assertNull(h.c.state.value!!.evaluation);assertNull(h.c.state.value!!.preview);assertNull(h.c.state.value!!.exception);assertNull(h.c.state.value!!.target);assertEquals(operation,h.c.state.value!!.operation);assertEquals("source_changed",h.c.state.value!!.error)}
    }
    @Test fun forbiddenReadClearsSensitiveUsageAndParentCache()=runBlocking {
        withHarness(this){h->h.c.openUsage(row);h.idle();h.backend.denyView="usage";h.c.refresh();h.idle();assertNull(h.c.state.value!!.usage);assertNull(h.c.state.value!!.configuration);assertTrue(h.c.state.value!!.unavailable);assertEquals(1,h.denied)}
    }
    @Test fun forbiddenWriteHidesStateButKeepsProtectedUnknownRequest()=runBlocking {
        withHarness(this){h->h.backend.writeStatus=403;h.c.openOperation(operation,execute=true);h.idle();assertNull(h.c.state.value!!.operation);assertNull(h.c.state.value!!.pending);assertEquals(1,h.journal.values.size);assertEquals(1,h.denied)}
    }
    @Test fun unauthorizedWriteClearsSessionAndRetainsRequestForOriginalIdentity()=runBlocking {
        withHarness(this){h->h.backend.writeStatus=401;h.c.openOperation(operation,execute=true);h.idle();assertNull(h.c.state.value);assertEquals(1,h.unauthorized);assertEquals(1,h.journal.values.size)}
    }
    @Test fun committedEvaluationLostResponseRecoversReceiptWithoutSecondCreate()=runBlocking {
        withHarness(this){h->h.c.openOperation(operation);h.idle();h.backend.dropAction="evaluation.create";h.c.createEvaluation();withTimeout(4000){while(h.backend.receipts.isEmpty())delay(5)};h.c.clear()
            h.c.openRequests();h.idle();assertNotNull(h.c.state.value!!.pending);h.c.recover();h.idle();assertEquals("eval",h.c.state.value!!.evaluation!!.id);assertEquals(1,h.backend.writes.count{it.getValue("action").jsonPrimitive.content=="evaluation.create"});assertTrue(h.journal.values.isEmpty())}
    }
    @Test fun missingReceiptReplaysExactlyOriginalMutationBody()=runBlocking {
        withHarness(this){h->h.c.openOperation(operation);h.idle();h.backend.dropAction="evaluation.create";h.backend.receiptFound=false;h.c.createEvaluation();withTimeout(4000){while(h.backend.receipts.isEmpty())delay(5)};h.c.clear()
            h.c.openRequests();h.idle();h.c.recover();h.idle();val writes=h.backend.writes.filter{it.getValue("action").jsonPrimitive.content=="evaluation.create"};assertEquals(2,writes.size);assertEquals(writes.first(),writes.last());assertTrue(h.journal.values.isEmpty())}
    }
    @Test fun authorizedOriginalLostResponseReplaysSameAuthorizationAndKeyAfterRestart()=runBlocking {
        withHarness(this){h->h.c.openRequests();h.idle();h.c.exception("exception");h.idle();h.backend.dropAction="time.submit";h.c.executeAuthorized();withTimeout(4000){while(h.backend.receipts.isEmpty())delay(5)};h.c.clear()
            h.c.openRequests();h.idle();h.c.recover();h.idle();assertEquals(2,h.backend.writes.size);assertEquals(h.backend.writes[0],h.backend.writes[1]);assertEquals(1,h.backend.commits);assertEquals(1,h.committed);assertEquals("consumed",h.c.state.value!!.exception!!.status)}
    }
    @Test fun reboundEmployeeCannotSeeOrReplayOldUnknownRequest()=runBlocking {
        withHarness(this){h->h.backend.writeStatus=403;h.c.openOperation(operation,execute=true);h.idle();assertEquals(1,h.journal.values.size);h.c.clear();h.boot=boot(person="new-person");h.c.openRequests();h.idle();assertNull(h.c.state.value!!.pending);h.c.recover();h.idle();assertEquals(1,h.backend.writes.size)}
    }
    @Test fun lateResponseAfterPermissionChangeDoesNotReturnSensitiveDetail()=runBlocking {
        MockWebServer().use{web->web.start(InetAddress.getByName("127.0.0.1"),0);val backend=Backend();web.dispatcher=backend;val h=Harness(this,web,backend)
            h.c.openUsage(row);h.idle();web.dispatcher=object:Dispatcher(){override fun dispatch(request:RecordedRequest)=backend.dispatch(request).setBodyDelay(200,TimeUnit.MILLISECONDS)}
            h.c.refresh();delay(30);h.boot=h.boot.copy(permissions=listOf("time.read"));delay(300);h.idle();assertNull(h.c.state.value);assertEquals(1,h.denied);h.c.clear()}
    }
    @Test fun committedWarningIsShownAsSuccessWithoutReplayingOrRecomputing()=runBlocking {
        withHarness(this){h->h.backend.warnings=true;h.c.openOperation(operation,execute=true);h.idle()
            assertEquals(1,h.committed);assertEquals("limit_operation_warning",h.c.state.value!!.message);assertEquals(540,h.c.state.value!!.warnings.single().proposedMinutes)
            assertTrue(h.journal.values.isEmpty());h.c.refresh();h.idle();assertEquals(1,h.backend.writes.size);assertTrue(h.backend.reads.isEmpty());assertEquals(listOf("time"),h.c.executedTargetIds())}
    }
    @Test fun recoveredPlainOriginalResultHasAVisibleConfirmedResultScreen()=runBlocking {
        withHarness(this){h->h.backend.dropAction="time.submit";h.c.openOperation(operation,execute=true);withTimeout(4000){while(h.backend.receipts.isEmpty())delay(5)};h.c.clear()
            h.c.openRequests();h.idle();h.c.recover();h.idle();assertEquals(LimitView.OPERATION,h.c.state.value!!.view);assertEquals("limit_operation_committed",h.c.state.value!!.message);assertEquals(1,h.backend.commits);assertEquals(listOf("time"),h.c.executedTargetIds())}
    }

    @Test fun summaryListDoesNotContainOrGrantDetailCapabilities()=runBlocking {
        withHarness(this){h->h.c.openRequests();h.idle();val summary=h.c.state.value!!.requests.items.single()
            assertNull(summary.sourceCurrent);assertEquals("time.submit",summary.action);assertEquals(1,summary.targetCount)
            assertNull(h.c.state.value!!.exception);assertNull(h.c.state.value!!.evaluation)
            val serialized=limitJson.encodeToString(summary);assertFalse(serialized.contains("authorization"));assertFalse(serialized.contains("reason"));assertFalse(serialized.contains("operation"))
            assertEquals(listOf("configuration","exceptions"),h.backend.reads.toList())
            h.c.exception(summary.id);h.idle();assertTrue(h.c.state.value!!.exception!!.mayExecute("u"));assertEquals("exception",h.backend.reads.last())}
    }

    @Test fun persistedEvaluationCanBeReopenedFromSummaryAfterLeavingFlow()=runBlocking {
        withHarness(this){h->h.c.openOperation(operation);h.idle();h.c.createEvaluation();h.idle();h.c.clear()
            h.c.openRequests();h.idle();h.c.evaluations();h.idle();val summary=h.c.state.value!!.evaluations.items.single()
            assertTrue(h.c.state.value!!.showEvaluations);assertNull(summary.sourceCurrent);assertNull(h.c.state.value!!.evaluation)
            h.c.evaluation(summary.id);h.idle();assertEquals(LimitView.OPERATION,h.c.state.value!!.view);assertEquals("eval",h.c.state.value!!.evaluation!!.id)
            assertTrue(h.c.state.value!!.evaluation!!.canRequestException);assertEquals(1,h.backend.writes.count{it.getValue("action").jsonPrimitive.content=="evaluation.create"})}
    }

    @Test fun failedConfigurationRefreshDoesNotKeepOldCurrentUsageVisible()=runBlocking {
        withHarness(this){h->h.c.openUsage(row);h.idle();assertNotNull(h.c.state.value!!.usage)
            h.backend.denyView="configuration";h.backend.readStatus=503;h.c.refresh();h.idle()
            assertNull(h.c.state.value!!.usage);assertNull(h.c.state.value!!.configuration);assertNotNull(h.c.state.value!!.error)}
    }

    @Test fun malformedErrorBodyIsUnknownAndDoesNotDeleteOriginalRequest()=runBlocking {
        withHarness(this){h->h.backend.malformedWrite=true;h.c.openOperation(operation,execute=true);h.idle()
            assertEquals("invalid_response",h.c.state.value!!.error);assertNotNull(h.c.state.value!!.pending);assertEquals(1,h.journal.values.size);assertEquals(0,h.committed)}
    }

}
