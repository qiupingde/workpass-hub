package com.workpasshub.android

import com.workpasshub.android.i18n.inlineText

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.data.*
import com.workpasshub.android.data.attendance.payloadHash
import com.workpasshub.android.data.timebatch.*
import com.workpasshub.android.ui.WorkPassViewModel
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.time.LocalDate
import java.util.UUID

/** Three real-service phases span process death and a transparent local response-truncation proxy. */
@RunWith(AndroidJUnit4::class)
class LiveTimeBatchQaTest {
    @get:Rule val compose=createAndroidComposeRule<MainActivity>()
    private val qa by lazy{QaUi(compose)}
    private val model by lazy{compose.runOnIdle{ViewModelProvider(compose.activity)[WorkPassViewModel::class.java]}}
    private val c get()=model.batchController
    private val date get()=qa.arg("batchDate")
    private val proof get()=File(compose.activity.filesDir,"c1-batch-$date.json")
    private fun tag(name:String)=compose.onNodeWithTag(name)
    private fun scroll(list:String,target:String){tag(list).performScrollToNode(hasTestTag(target))}
    private fun idle(allowError:Boolean=false){compose.waitUntil(100000){!model.state.value.loading&&!model.state.value.busy&&c.state.value?.loading!=true};assertNull(model.state.value.error);if(!allowError)assertNull(c.state.value?.error)}
    private fun login(role:String="reviewer"){
        compose.waitForIdle()
        compose.waitUntil(30000){!model.state.value.loading&&!model.state.value.busy}
        if(model.state.value.boot==null){
            if(model.tenantLogin.state.value.selected==null){
                tag("login-company-search").performTextReplacement(qa.arg("companySearch"))
                compose.waitUntil(90000){model.tenantLogin.state.value.searched||model.tenantLogin.state.value.searchFailed}
                assertFalse(model.tenantLogin.state.value.searchFailed)
                tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
            }
            tag("login-employee-number").performTextReplacement(qa.arg("${role}Number"))
            tag("login-password").performTextReplacement(qa.arg("password"))
            tag("login-password").performImeAction()
            compose.waitUntil(100000){!model.state.value.loading&&!model.state.value.busy&&(model.state.value.boot!=null||model.state.value.error!=null)}
            qa.idle();assertNull(model.state.value.error)
        }else{qa.waitFor(R.string.home);qa.idle();qa.selectCompany(qa.arg("companyName"))}
    }
    private fun open(){qa.nav("time");tag("time-open-batch").performScrollTo().performClick();idle()}
    private fun logout(){
        qa.nav("profile");qa.node(R.string.sign_out).performScrollTo().performClick()
        compose.onAllNodesWithText(qa.text(R.string.sign_out)).onLast().performClick()
        compose.waitUntil(60000){model.state.value.boot==null&&!model.state.value.busy}
        tag("login-employee-number").assertExists()
    }
    private fun backToMain(){compose.runOnIdle{c.clear()};qa.idle()}
    private fun fillTemplate(remark:String){
        scroll("batch-detail","batch-template");tag("batch-template").performClick();idle()
        mapOf("startTime" to "09:00","endTime" to "18:00","breakMinutes" to "60","normalMinutes" to "480","otMinutes" to "0","remark" to remark).forEach{(key,value)->scroll("batch-editor","batch-field-$key");tag("batch-field-$key").performTextReplacement(value)}
        scroll("batch-editor","batch-editor-save");tag("batch-editor-save").performClick();idle()
    }
    private fun override(item:BatchItem,values:Map<String,String>){
        scroll("batch-detail","batch-edit-${item.itemId}");tag("batch-edit-${item.itemId}").performClick();idle()
        values.forEach{(key,value)->scroll("batch-editor","batch-override-$key");tag("batch-override-$key").performClick();scroll("batch-editor","batch-field-$key");tag("batch-field-$key").performTextReplacement(value)}
        scroll("batch-editor","batch-editor-save");tag("batch-editor-save").performClick();idle()
    }
    private fun allItems(batchId:String):List<BatchItem> =runBlocking{
        val api=qa.api();val rows=mutableListOf<BatchItem>();var page=1
        do{val result:Page<BatchItem> =api.batchRead(qa.arg("companyId"),"items",mapOf("id" to batchId,"page" to "$page","pageSize" to "20"));rows+=result.items;page++}while(rows.size<result.total)
        rows
    }
    private fun preview(){scroll("batch-detail","batch-preview");tag("batch-preview").performClick();idle();assertTrue(c.state.value!!.batch!!.previewComplete)}
    private fun unit(index:Int)=c.state.value!!.batch!!.units[index]
    private fun unitAction(index:Int,stage:String,expected:String="committed"){
        val unit=unit(index);val label="batch-unit-$stage-${unit.id}"
        scroll("batch-detail",label);tag(label).performScrollTo().performClick()
        if(stage!="refresh")compose.onNodeWithText(inlineText(R.string.inline_confirm_563fd5ab)).performClick()
        idle();assertEquals(expected,c.state.value!!.lastUnit!!.outcome)
        qa.screenshot("c1-$date-unit-${index+1}-$stage-$expected")
        compose.onNodeWithText(inlineText(R.string.inline_ok_3215dae8)).performClick()
    }
    private fun writeProof(value:JsonObject){proof.writeText(value.toString());File(compose.activity.getExternalFilesDir(null),"qa-c1-$date-proof.json").writeText(value.toString())}
    private fun readProof()=batchJson.parseToJsonElement(proof.readText()).jsonObject

    private fun prepare(){
        login();open();tag("batch-create-start").performScrollTo().performClick();idle()
        scroll("batch-selection","batch-date");tag("batch-date").performClick();qa.selectDate(LocalDate.parse(date));idle()
        scroll("batch-selection","batch-site-${qa.arg("siteId")}");tag("batch-site-${qa.arg("siteId")}").performClick();idle()
        assertEquals(26,c.state.value!!.people.total);assertEquals(20,c.state.value!!.people.items.size)
        val explicit=qa.args.getString("selectionMode")=="explicit"
        if(explicit){c.state.value!!.people.items.forEach{person->scroll("batch-selection","batch-person-${person.id}");tag("batch-person-${person.id}").performClick()}}
        else{scroll("batch-selection","batch-select-all");tag("batch-select-all").performClick()}
        scroll("batch-selection","batch-people-next");tag("batch-people-next").performClick();idle();assertEquals(2,c.state.value!!.people.page);assertEquals(6,c.state.value!!.people.items.size)
        if(explicit){c.state.value!!.people.items.forEach{person->scroll("batch-selection","batch-person-${person.id}");tag("batch-person-${person.id}").performClick()}}
        else{val last=c.state.value!!.people.items.last();scroll("batch-selection","batch-person-${last.id}");tag("batch-person-${last.id}").performClick();assertEquals(25,c.state.value!!.selection.count(26));tag("batch-person-${last.id}").performClick()}
        assertEquals(26,c.state.value!!.selection.count(26));qa.screenshot("c1-$date-cross-page-selection")
        scroll("batch-selection","batch-save-selection");tag("batch-save-selection").performClick();idle()
        val id=c.state.value!!.batch!!.id
        assertEquals(26,c.state.value!!.batch!!.selectedCount);assertEquals(0,c.state.value!!.batch!!.savedCount);assertNull(c.state.value!!.batch!!.template)
        fillTemplate("C1 original shared template")
        val first=c.state.value!!.items.items[0];val second=c.state.value!!.items.items[1]
        override(first,mapOf("normalMinutes" to "420","otMinutes" to "60","remark" to "C1 person A override"))
        override(second,mapOf("breakMinutes" to "90","normalMinutes" to "450","remark" to "C1 person B override"))
        fillTemplate("C1 revised shared template")
        var excluded:String?=null
        if(!explicit){scroll("batch-detail","batch-items-next");tag("batch-items-next").performClick();idle();val last=c.state.value!!.items.items.last();excluded=last.itemId;scroll("batch-detail","batch-exclude-${last.itemId}");tag("batch-exclude-${last.itemId}").performClick();idle();assertEquals(1,c.state.value!!.batch!!.excludedCount)}
        val items=allItems(id);assertEquals(26,items.size)
        assertEquals(420,items.single{it.itemId==first.itemId}.effective!!.normalMinutes);assertEquals(60,items.single{it.itemId==first.itemId}.effective!!.otMinutes)
        assertEquals(450,items.single{it.itemId==second.itemId}.effective!!.normalMinutes);assertEquals(90,items.single{it.itemId==second.itemId}.effective!!.breakMinutes)
        assertEquals("C1 person A override",items.single{it.itemId==first.itemId}.effective!!.remark)
        assertTrue(items.all{it.target==null})
        writeProof(buildJsonObject{put("batchId",id);put("date",date);put("selectionMode",if(explicit)"explicit"else"all_matching");put("selectedCount",26);put("expectedTargets",if(explicit)26 else 25);put("excludedItemId",excluded);put("firstItemId",first.itemId);put("secondItemId",second.itemId)})
        qa.screenshot("c1-$date-server-input-saved")
    }

    private fun reopen():JsonObject{
        login();open();val proof=readProof();val id=proof.getValue("batchId").jsonPrimitive.content
        scroll("batch-list","batch-open-$id");tag("batch-open-$id").performClick();idle()
        assertEquals(id,c.state.value!!.batch!!.id);assertEquals("C1 revised shared template",c.state.value!!.batch!!.template!!.remark)
        return proof
    }
    private fun loseResponse(){
        val proof=reopen();assertEquals(0,c.state.value!!.batch!!.savedCount)
        qa.screenshot("c1-$date-reopened-server-draft");preview()
        val first=unit(0);scroll("batch-detail","batch-unit-save-${first.id}");tag("batch-unit-save-${first.id}").performScrollTo().performClick()
        qa.screenshot("c1-$date-before-unit-confirm")
        compose.onNodeWithText(inlineText(R.string.inline_confirm_563fd5ab)).performClick()
        idle(allowError=true);assertNotNull(c.state.value!!.error)
        val pending=requireNotNull(c.state.value!!.pending);assertEquals("unit.save",pending.action)
        val body=buildJsonObject{put("companyId",pending.identity.companyId);put("action",pending.action);put("data",pending.data)}
        val updated=JsonObject(proof+mapOf("requestKeyHash" to JsonPrimitive(payloadHash(pending.requestKey.toByteArray())),"forwardedBodyHash" to JsonPrimitive(payloadHash(body.toString().toByteArray())),"firstUnitId" to JsonPrimitive(first.id)))
        writeProof(updated)
        qa.screenshot("c1-$date-response-unknown")
        compose.onNodeWithText(inlineText(R.string.inline_ok_3215dae8)).performClick();tag("batch-recover").assertExists();qa.screenshot("c1-$date-original-request-pending")
    }

    private fun resume(){
        login();open();var proof=readProof();val id=proof.getValue("batchId").jsonPrimitive.content
        val pending=requireNotNull(c.state.value!!.pending)
        assertEquals(proof.getValue("requestKeyHash").jsonPrimitive.content,payloadHash(pending.requestKey.toByteArray()))
        val body=buildJsonObject{put("companyId",pending.identity.companyId);put("action",pending.action);put("data",pending.data)}
        assertEquals(proof.getValue("forwardedBodyHash").jsonPrimitive.content,payloadHash(body.toString().toByteArray()))
        tag("batch-recover").performClick();idle();assertNull(c.state.value!!.pending)
        val recovered=c.state.value!!.lastUnit!!;assertTrue(recovered.committed());assertEquals(10,recovered.items.size)
        val targets=JsonArray(recovered.items.sortedBy{it.itemId}.map{buildJsonObject{put("itemId",it.itemId);put("timesheetId",it.timesheetId);put("version",it.version)}})
        proof=JsonObject(proof+mapOf("targetIdsHash" to JsonPrimitive(payloadHash(targets.toString().toByteArray()))));writeProof(proof)
        qa.screenshot("c1-$date-real-receipt-recovered");compose.onNodeWithText(inlineText(R.string.inline_ok_3215dae8)).performClick()
        val firstIds=allItems(id).filter{it.unitId==unit(0).id}.mapNotNull{it.target?.id}.toSet();assertEquals(10,firstIds.size)
        val secondUnit=unit(1)
        val collision=allItems(id).first{it.unitId==secondUnit.id&&!it.excluded&&it.available}
        val api=qa.api();val company=qa.arg("companyId")
        // Explicit QA setup after preview: a normal API write creates a late conflict, no database access.
        val conflictId=runBlocking{api.command(company,"time.save",buildJsonObject{put("personId",collision.personId);put("siteId",qa.arg("siteId"));put("date",date);put("startTime","09:00");put("endTime","18:00");put("breakMinutes",60);put("normalMinutes",480);put("otMinutes",0);put("remark","C1 isolated late conflict");put("idempotencyKey",UUID.randomUUID().toString())}).jsonObject.getValue("id").jsonPrimitive.content}
        unitAction(1,"save","blocked")
        assertTrue(allItems(id).filter{it.unitId==secondUnit.id}.all{it.target==null});assertEquals(firstIds,allItems(id).filter{it.unitId==unit(0).id}.mapNotNull{it.target?.id}.toSet())
        val conflict=runBlocking{api.conflictTimesheet(company,conflictId)}!!
        runBlocking{api.command(company,"time.void",buildJsonObject{put("id",conflict.id);put("version",conflict.version);put("reason","Remove isolated late conflict after atomic rollback assertion");put("idempotencyKey",UUID.randomUUID().toString())})}
        preview();unitAction(1,"save");unitAction(2,"save")
        var items=allItems(id);assertEquals(proof.getValue("expectedTargets").jsonPrimitive.int,items.count{it.target!=null});assertEquals(firstIds,items.filter{it.unitId==unit(0).id}.mapNotNull{it.target?.id}.toSet())
        proof["excludedItemId"]?.takeUnless{it is JsonNull}?.jsonPrimitive?.content?.let{excluded->val item=items.single{it.itemId==excluded};assertTrue(item.excluded);assertFalse(item.canEdit);assertFalse(item.canExclude)}

        finish(proof)
    }

    private fun finish(proof:JsonObject){
        val id=proof.getValue("batchId").jsonPrimitive.content
        val api=qa.api();val company=qa.arg("companyId")
        var items=allItems(id)
        val firstIds=items.filter{it.unitId==unit(0).id}.mapNotNull{it.target?.id}.toSet()
        assertEquals(10,firstIds.size)
        assertEquals(proof.getValue("expectedTargets").jsonPrimitive.int,items.count{it.target!=null})
        // Reuse the existing native single-timesheet editor, then explicitly refresh its batch manifest.
        val firstItem=items.single{it.itemId==proof.getValue("firstItemId").jsonPrimitive.content}
        scroll("batch-detail","batch-target-${firstItem.itemId}");tag("batch-target-${firstItem.itemId}").performClick();idle();tag("batch-target").assertExists()
        scroll("batch-target","batch-edit-target");tag("batch-edit-target").performClick();qa.idle()
        qa.node(R.string.remark).performScrollTo().performTextReplacement("C1 edited through original timesheet")
        qa.node(R.string.save_draft).performScrollTo().performClick();idle()
        tag("batch-target").performScrollToNode(hasText(inlineText(R.string.inline_return_to_batch_units_7fd0e4d7)))
        compose.onNodeWithText(inlineText(R.string.inline_return_to_batch_units_7fd0e4d7)).performClick();idle()
        unitAction(0,"submit","blocked");assertTrue(allItems(id).mapNotNull{it.target}.all{it.status=="draft"})
        unitAction(0,"refresh");preview()
        for(index in 0..2)unitAction(index,"submit")
        items=allItems(id);assertEquals(proof.getValue("expectedTargets").jsonPrimitive.int,items.count{it.target?.status=="submitted"});assertEquals(firstIds,items.filter{it.unitId==unit(0).id}.mapNotNull{it.target?.id}.toSet())
        val exact=runBlocking{api.conflictTimesheet(company,firstItem.target!!.id)}!!;assertEquals("C1 edited through original timesheet",exact.remark)
        assertEquals("completed",c.state.value!!.batch!!.status)
        qa.screenshot("c1-$date-completed-submitted-not-approved")
        writeProof(JsonObject(proof+mapOf("finalStatus" to JsonPrimitive("completed"),"submittedCount" to JsonPrimitive(items.count{it.target?.status=="submitted"}),"stableFirstUnitIds" to JsonArray(firstIds.sorted().map(::JsonPrimitive)),"lateConflictVoided" to JsonPrimitive(true))))
        backToMain();logout();checkRoles(id)
    }
    private fun checkRoles(id:String){
        login("hr");open();scroll("batch-list","batch-open-$id");tag("batch-open-$id").performClick();idle();assertEquals("completed",c.state.value!!.batch!!.status);qa.screenshot("c1-$date-hr-server-batch");backToMain();logout()
        login("employee");qa.nav("time");tag("time-open-batch").assertDoesNotExist();val self=requireNotNull(model.state.value.boot!!.membership?.personId);assertTrue(model.state.value.timePage.items.all{it.personId==self});qa.screenshot("c1-$date-employee-own-timesheets");logout()
    }
    @Test fun serverBatchAcrossPagesRestartUnknownResponseAndPartialRecovery(){
        assumeTrue(qa.args.getString("batch")=="true")
        when(qa.arg("phase")){"prepare"->prepare();"lose-response"->loseResponse();"resume"->resume();"resume-tail"->finish(reopen());"role-readback"->checkRoles(readProof().getValue("batchId").jsonPrimitive.content);"readback"->{
            val proof=reopen();val batch=c.state.value!!.batch!!
            assertEquals("completed",batch.status);assertEquals(proof.getValue("expectedTargets").jsonPrimitive.int,batch.submittedCount)
            assertEquals(batch.submittedCount,allItems(batch.id).count{it.target?.status=="submitted"})
            scroll("batch-detail","batch-unit-${unit(0).id}");qa.screenshot("c1-$date-final-layout-readback")
            backToMain();logout()
        };else->error("Unknown isolated phase")}
    }
}
