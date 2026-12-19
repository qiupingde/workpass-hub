package com.workpasshub.android

import com.workpasshub.android.data.*
import com.workpasshub.android.data.timebatch.*
import com.workpasshub.android.ui.timebatch.TimeBatchController
import kotlinx.coroutines.*
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.*
import okhttp3.CookieJar
import okhttp3.mockwebserver.*
import org.junit.Assert.*
import org.junit.Test
import java.net.InetAddress
import java.util.concurrent.CopyOnWriteArrayList

class TimeBatchTest {
    private val identity=BatchIdentity("https://example.invalid/","actor","company")
    @Test fun explicitSelectionRetainsIdsAcrossPagesAndDeduplicatesToggles(){
        var selection=BatchSelection()
        (1..26).forEach{selection=selection.toggle("p$it")}
        assertEquals(26,selection.count(20));selection=selection.toggle("p22")
        assertEquals(25,selection.fields("").getValue("personIds").jsonArray.size)
        assertFalse(selection.contains("p22"));assertTrue(selection.contains("p26"))
    }
    @Test fun allMatchingCarriesServerFilterAndExclusionsRatherThanFirstPageIds(){
        val selection=BatchSelection(allMatching=true).toggle("p26")
        val wire=selection.fields("carpenter")
        assertEquals(25,selection.count(26));assertFalse(wire.containsKey("personIds"))
        assertEquals("carpenter",wire.getValue("search").jsonPrimitive.content)
        assertEquals("p26",wire.getValue("excludedPersonIds").jsonArray.single().jsonPrimitive.content)
    }
    @Test fun blankTemplateNeverTurnsIntoZeroWork(){
        assertTrue(BatchEditor().empty)
        assertTrue(runCatching{BatchEditor().template()}.isFailure)
        val zero=BatchEditor(breaks="0",normal="0",overtime="0").template()
        assertEquals(0,zero.normalMinutes);assertEquals(JsonNull,zero.fields().getValue("startTime"))
    }
    @Test fun endAtMidnightAndBalancedMinutesAreExplicit(){
        assertEquals("24:00",BatchEditor("20:00","24:00","0","240","0").template().endTime)
        assertTrue(runCatching{BatchEditor("22:00","06:00","0","480","0").template()}.isFailure)
        assertTrue(runCatching{BatchEditor("09:00","18:00","60","480","1").template()}.isFailure)
        assertTrue(runCatching{BatchEditor("","","60","480","0").template()}.isFailure)
    }
    @Test fun unavailableItemHasNoInventedPersonInputsOrTargets(){
        val item=batchJson.decodeFromString<BatchItem>("""{"itemId":"i","ordinal":2,"unitId":"u","version":1,"available":false,"excluded":false,"status":"unavailable","issues":[],"canEdit":false,"canExclude":true}""")
        assertNull(item.personName);assertNull(item.personId);assertNull(item.effective);assertNull(item.target);assertFalse(item.canEdit)
    }
    @Test fun blockedResponseCannotContainPartialTargetSuccess(){
        val request=buildJsonObject{put("id","b");put("unitId","u")}
        val result=BatchUnitResult("b",2,"u","save","blocked",listOf(BatchUnitTarget("i","t",1)))
        assertFalse(result.committed())
        assertTrue(runCatching{validateBatchResult("unit.save",request,batchJson.encodeToJsonElement(result).jsonObject)}.isFailure)
        validateBatchResult("unit.save",request,batchJson.encodeToJsonElement(result.copy(items=emptyList())).jsonObject)
    }
    @Test fun responseFromDifferentBatchOrUnitCannotAcknowledgePendingRequest(){
        val request=buildJsonObject{put("id","b");put("unitId","u")}
        val result=BatchUnitResult("other",2,"u","save","committed")
        assertTrue(runCatching{validateBatchResult("unit.save",request,batchJson.encodeToJsonElement(result).jsonObject)}.isFailure)
        assertTrue(runCatching{validateBatchResult("unit.save",request,batchJson.encodeToJsonElement(result.copy(id="b",unitId="other")).jsonObject)}.isFailure)
    }
    @Test fun pendingRequestIdentityAndOriginalBodySurviveSerialization(){
        val body=buildJsonObject{put("id","b");put("version",7);put("unitId","u");put("unitRevision",3);put("expectedInputHash","hash");put("idempotencyKey","fixed-key-123")}
        val pending=PendingBatchCommand(identity,"unit.submit",body,123)
        assertEquals(pending,batchJson.decodeFromString<PendingBatchCommand>(batchJson.encodeToString(pending)))
        assertEquals(3,setOf(identity.scope,identity.copy(userId="other").scope,identity.copy(companyId="other").scope).size)
        assertNotEquals(identity.scope,identity.copy(server="https://else.invalid/").scope)
    }

    private class MemoryJournal:BatchJournal{
        val values=mutableMapOf<BatchIdentity,PendingBatchCommand>()
        override fun read(identity:BatchIdentity)=values[identity]
        override fun write(value:PendingBatchCommand){check(values[value.identity]==null||values[value.identity]==value);values[value.identity]=value}
        override fun clear(value:PendingBatchCommand){check(values[value.identity]==value);values.remove(value.identity)}
    }
    private class Server:Dispatcher(){
        val writes=CopyOnWriteArrayList<JsonObject>()
        val reads=CopyOnWriteArrayList<String>()
        var version=1;var processed=0;var count=106;var drop=false;var receiptFound=false;var denyItems=false;var conflictNext=false;var writeStatus=200
        var lastResult:JsonObject?=null
        var lastAction:String?=null
        fun batch()=batchJson.decodeFromString<TimeBatch>("""{"id":"batch","version":$version,"inputRevision":1,"siteId":"site","siteName":"Learning site","date":"2026-11-05","status":"draft","atomicity":"unit","createdAt":1,"updatedAt":1,"selectionCapturedAt":1,"selectionHash":"fixed","selectedCount":$count,"excludedCount":0,"savedCount":0,"submittedCount":0,"unavailableCount":0,"errorCount":0,"warningCount":0,"previewComplete":${processed>=count},"previewProcessed":$processed,"canEdit":true,"canPreview":true,"canCancel":true,"template":null,"units":[]}""")
        private fun ok(data:JsonElement)=MockResponse().setBody(buildJsonObject{put("code",0);put("data",data)}.toString())
        override fun dispatch(request:RecordedRequest):MockResponse{
            if(request.method=="POST"){
                val body=batchJson.parseToJsonElement(request.body.readUtf8()).jsonObject
                writes+=body;val action=body.getValue("action").jsonPrimitive.content
                if(writeStatus!=200)return MockResponse().setResponseCode(writeStatus).setBody("""{"code":$writeStatus,"message":"Access changed"}""")
                if(conflictNext){conflictNext=false;version++;return MockResponse().setResponseCode(409).setBody("""{"code":409,"message":"stale version"}""")}
                version++
                if(action=="batch.preview")processed=minOf(count,processed+50)
                val result=buildJsonObject{put("id","batch");put("version",version)}
                lastAction=action;lastResult=result
                if(drop){drop=false;return MockResponse().setSocketPolicy(SocketPolicy.NO_RESPONSE)}
                return ok(result)
            }
            val view=request.requestUrl!!.queryParameter("view").orEmpty();reads+=view
            return when(view){
                "configuration"->ok(batchJson.encodeToJsonElement(BatchConfiguration(true,true)))
                "batches"->ok(batchJson.encodeToJsonElement(Page(listOf(batch()),1,1,20)))
                "batch"->ok(batchJson.encodeToJsonElement(batch()))
                "items"->if(denyItems)MockResponse().setResponseCode(403).setBody("""{"code":403,"message":"revoked"}""")else ok(batchJson.encodeToJsonElement(Page<BatchItem>()))
                "sites"->ok(batchJson.encodeToJsonElement(Page(listOf(BatchSite("site","Learning site")),1,1,20)))
                "people"->ok(batchJson.encodeToJsonElement(Page((1..20).map{BatchPerson("p$it","Person $it","P$it","active")},26,1,20)))
                "receipt"->ok(batchJson.encodeToJsonElement(BatchReceipt(receiptFound,if(receiptFound)lastAction else null,if(receiptFound)lastResult else null)))
                else->MockResponse().setResponseCode(404)
            }
        }
    }
    private suspend fun idle(c:TimeBatchController)=withTimeout(10000){while(c.state.value?.loading==true)delay(10)}
    private fun boot(user:String="actor")=Bootstrap(user=User(user),company=Company("company","Learning company"),permissions=listOf("time.write"))
    @Test fun wholeBatchPreviewPostsEachServerCursorPageUsingNewVersionAndKey()=runBlocking{
        MockWebServer().use{web->val backend=Server();web.dispatcher=backend;web.start(InetAddress.getByName("127.0.0.1"),0)
            val api=WorkPassApi("http://127.0.0.1:${web.port}/",CookieJar.NO_COOKIES);val journal=MemoryJournal();val c=TimeBatchController(this,{api},{boot()},journal,{error("unexpected401")})
            c.open();idle(c);c.detail("batch");idle(c);c.preview();idle(c)
            assertNull(c.state.value!!.error);assertTrue(c.state.value!!.batch!!.previewComplete);assertEquals(106,backend.processed)
            assertEquals(3,backend.writes.size)
            val requests=backend.writes.map{it.getValue("data").jsonObject}
            assertEquals(listOf(1,2,3),requests.map{it.getValue("version").jsonPrimitive.int})
            assertEquals(3,requests.map{it.getValue("idempotencyKey").jsonPrimitive.content}.distinct().size)
            assertTrue(journal.values.isEmpty());c.clear()
        }
    }
    @Test fun committedButLostResponseRecoversReceiptWithoutSecondCreate()=runBlocking{
        MockWebServer().use{web->val backend=Server().apply{drop=true;receiptFound=true};web.dispatcher=backend;web.start(InetAddress.getByName("127.0.0.1"),0)
            val api=WorkPassApi("http://127.0.0.1:${web.port}/",CookieJar.NO_COOKIES);val journal=MemoryJournal()
            fun controller()=TimeBatchController(this,{api},{boot()},journal,{error("unexpected401")})
            val first=controller();first.open();idle(first);first.createScreen();idle(first);first.site("site");idle(first);first.selectAll(true);first.create()
            withTimeout(10000){while(backend.writes.isEmpty())delay(10)}
            val original=journal.values.values.single();first.clear()
            val reopened=controller();reopened.open();idle(reopened);assertEquals(original,reopened.state.value!!.pending)
            reopened.recover();idle(reopened)
            assertEquals(1,backend.writes.size);assertTrue(journal.values.isEmpty());assertEquals("batch",reopened.state.value!!.batch!!.id);reopened.clear()
        }
    }
    @Test fun missingReceiptReplaysExactOriginalBodyAfterControllerRestart()=runBlocking{
        MockWebServer().use{web->val backend=Server().apply{drop=true};web.dispatcher=backend;web.start(InetAddress.getByName("127.0.0.1"),0)
            val api=WorkPassApi("http://127.0.0.1:${web.port}/",CookieJar.NO_COOKIES);val journal=MemoryJournal()
            fun controller()=TimeBatchController(this,{api},{boot()},journal,{error("unexpected401")})
            val first=controller();first.open();idle(first);first.createScreen();idle(first);first.site("site");idle(first);first.selectAll(true);first.create()
            withTimeout(10000){while(backend.writes.isEmpty())delay(10)};first.clear()
            val reopened=controller();reopened.open();idle(reopened);reopened.recover();idle(reopened)
            assertNull(reopened.state.value!!.error);assertEquals(2,backend.writes.size);assertEquals(backend.writes[0],backend.writes[1]);assertTrue(journal.values.isEmpty());reopened.clear()
        }
    }
    @Test fun otherAccountCannotSeeOrReplayOriginalPendingCommand()=runBlocking{
        MockWebServer().use{web->val backend=Server();web.dispatcher=backend;web.start(InetAddress.getByName("127.0.0.1"),0)
            val api=WorkPassApi("http://127.0.0.1:${web.port}/",CookieJar.NO_COOKIES);val journal=MemoryJournal();val old=BatchIdentity(api.server.toString(),"old","company")
            journal.write(PendingBatchCommand(old,"batch.create",buildJsonObject{put("idempotencyKey","original-key-123")},1))
            val c=TimeBatchController(this,{api},{boot()},journal,{error("unexpected401")});c.open();idle(c);assertNull(c.state.value!!.pending);c.recover();idle(c)
            assertTrue(backend.writes.isEmpty());assertNotNull(journal.read(old));c.clear()
        }
    }
    @Test fun definitiveVersionConflictClearsAttemptAndReadsLatestBatch()=runBlocking{
        MockWebServer().use{web->val backend=Server();web.dispatcher=backend;web.start(InetAddress.getByName("127.0.0.1"),0)
            val api=WorkPassApi("http://127.0.0.1:${web.port}/",CookieJar.NO_COOKIES);val journal=MemoryJournal();val c=TimeBatchController(this,{api},{boot()},journal,{error("unexpected401")})
            c.open();idle(c);c.detail("batch");idle(c);c.editTemplate();c.template(BatchEditor("09:00","18:00","60","480","0"));backend.conflictNext=true;c.saveTemplate();idle(c)
            assertNotNull(c.state.value!!.error);assertNull(c.state.value!!.pending);assertTrue(journal.values.isEmpty());assertEquals(2,c.state.value!!.batch!!.version);c.clear()
        }
    }
    @Test fun revokedItemReadClearsWholeSensitiveBatchProjection()=runBlocking{
        MockWebServer().use{web->val backend=Server();web.dispatcher=backend;web.start(InetAddress.getByName("127.0.0.1"),0)
            val api=WorkPassApi("http://127.0.0.1:${web.port}/",CookieJar.NO_COOKIES);val c=TimeBatchController(this,{api},{boot()},MemoryJournal(),{error("unexpected401")})
            c.open();idle(c);c.detail("batch");idle(c);assertNotNull(c.state.value!!.batch);backend.denyItems=true;c.items();idle(c)
            assertNull(c.state.value!!.batch);assertTrue(c.state.value!!.items.items.isEmpty());assertNull(c.state.value!!.target);assertTrue(c.state.value!!.unavailable);c.clear()
        }
    }
    @Test fun unauthorizedWriteClearsSessionButPreservesOriginalUnknownRequest()=runBlocking{
        MockWebServer().use{web->val backend=Server();web.dispatcher=backend;web.start(InetAddress.getByName("127.0.0.1"),0)
            val api=WorkPassApi("http://127.0.0.1:${web.port}/",CookieJar.NO_COOKIES);val journal=MemoryJournal();var expired=false
            val c=TimeBatchController(this,{api},{boot()},journal,{expired=true})
            c.open();idle(c);c.detail("batch");idle(c);c.editTemplate();c.template(BatchEditor("09:00","18:00","60","480","0"));backend.writeStatus=401;c.saveTemplate();idle(c)
            assertTrue(expired);assertNull(c.state.value);assertEquals(1,journal.values.size)
            assertEquals(backend.writes.single().getValue("data"),journal.values.values.single().data)
        }
    }
    @Test fun forbiddenWriteHidesSensitiveStateWithoutDeletingRecoveryRequest()=runBlocking{
        MockWebServer().use{web->val backend=Server();web.dispatcher=backend;web.start(InetAddress.getByName("127.0.0.1"),0)
            val api=WorkPassApi("http://127.0.0.1:${web.port}/",CookieJar.NO_COOKIES);val journal=MemoryJournal()
            val c=TimeBatchController(this,{api},{boot()},journal,{error("unexpected401")})
            c.open();idle(c);c.detail("batch");idle(c);c.editTemplate();c.template(BatchEditor("09:00","18:00","60","480","0"));backend.writeStatus=403;c.saveTemplate();idle(c)
            assertNull(c.state.value!!.batch);assertNull(c.state.value!!.templateEditor);assertNull(c.state.value!!.configuration);assertTrue(c.state.value!!.unavailable)
            assertEquals(journal.values.values.single(),c.state.value!!.pending);c.clear()
        }
    }
    @Test fun companySwitchCancelsUnknownWriteAndNeverReplaysUnderNewCompany()=runBlocking{
        MockWebServer().use{web->val backend=Server().apply{drop=true};web.dispatcher=backend;web.start(InetAddress.getByName("127.0.0.1"),0)
            val api=WorkPassApi("http://127.0.0.1:${web.port}/",CookieJar.NO_COOKIES);val journal=MemoryJournal();var current=boot()
            val c=TimeBatchController(this,{api},{current},journal,{error("unexpected401")})
            c.open();idle(c);c.createScreen();idle(c);c.site("site");idle(c);c.selectAll(true);c.create()
            withTimeout(10000){while(backend.writes.isEmpty())delay(10)}
            val original=journal.values.values.single();c.clear();current=current.copy(company=Company("other-company","Other company"));c.open();idle(c);c.recover();idle(c)
            assertEquals("other-company",c.state.value!!.identity.companyId);assertNull(c.state.value!!.pending);assertNull(c.state.value!!.batch)
            assertEquals(1,backend.writes.size);assertEquals(original,journal.read(original.identity));c.clear()
        }
    }
    @Test fun workLimitReevaluationReadsCurrentHeaderUnitRevisionAndInputHash()=runBlocking {
        MockWebServer().use { web ->
            web.start(InetAddress.getByName("127.0.0.1"),0)
            val backend=Server()
            fun current(version:Int,revision:Int,hash:String)=backend.batch().copy(version=version,units=listOf(BatchUnit("unit",revision,hash,10,10,10,0,"saved",0,0,false,true,true)))
            fun ok(value:JsonElement)=MockResponse().setBody(buildJsonObject{put("code",0);put("data",value)}.toString())
            web.enqueue(ok(batchJson.encodeToJsonElement(BatchConfiguration(true,true))))
            web.enqueue(ok(batchJson.encodeToJsonElement(Page<TimeBatch>())))
            web.enqueue(ok(batchJson.encodeToJsonElement(current(4,1,"old-hash"))))
            web.enqueue(ok(batchJson.encodeToJsonElement(Page<BatchItem>())))
            web.enqueue(ok(batchJson.encodeToJsonElement(current(9,3,"new-hash"))))
            web.enqueue(ok(batchJson.encodeToJsonElement(Page<BatchItem>())))
            val api=WorkPassApi("http://127.0.0.1:${web.port}/",CookieJar.NO_COOKIES)
            val c=TimeBatchController(this,{api},{boot()},MemoryJournal(),{})
            var sent:com.workpasshub.android.data.worklimit.LimitOperation?=null
            c.onWorkLimitOperation={sent=it};c.open();idle(c);c.detail("batch");idle(c)
            c.inspectLimits(c.state.value!!.batch!!.units.single(),"submit");idle(c)
            assertEquals("batch.unit.submit",sent!!.action);assertEquals(9,sent!!.data.getValue("version").jsonPrimitive.int)
            assertEquals(3,sent!!.data.getValue("unitRevision").jsonPrimitive.int);assertEquals("new-hash",sent!!.data.getValue("expectedInputHash").jsonPrimitive.content)
            val requests=List(6){web.takeRequest()};assertTrue(requests.all{it.method=="GET"});assertEquals("batch",requests[4].requestUrl!!.queryParameter("id"));c.clear()
        }
    }

}
