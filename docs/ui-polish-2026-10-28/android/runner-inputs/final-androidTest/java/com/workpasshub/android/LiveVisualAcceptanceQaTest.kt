package com.workpasshub.android

import android.os.Build
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.workpasshub.android.data.*
import com.workpasshub.android.data.workquantity.*
import com.workpasshub.android.data.entitlement.*
import com.workpasshub.android.ui.*
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.util.Locale

/** Read-only live role matrix. Every navigation is a native click; no mocked API or injected UI state. */
@RunWith(AndroidJUnit4::class)
class LiveVisualAcceptanceQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private val rows = mutableListOf<JsonObject>()
    private fun tag(value: String) = compose.onNodeWithTag(value)
    private fun label(en: String, zh: String) = if(Locale.getDefault().language == "zh") zh else en
    private fun shot(name: String) = qa.screenshot("visual-${qa.arg("role")}-${qa.arg("attempt")}-${Build.VERSION.SDK_INT}-$name")
    private fun record(module: String, result: String, count: Int? = null) { rows += buildJsonObject { put("module",module);put("result",result);count?.let{put("rows",it)} } }
    private fun idle() {
        compose.waitUntil(100_000) {
            !model.state.value.loading && !model.state.value.busy &&
            model.attendanceController.state.value?.loading != true && model.quantityController.state.value?.loading != true &&
            model.entitlementController.state.value?.loading != true && model.holidayController.state.value?.loading != true &&
            model.planningController.state.value?.loading != true && model.rosterController.state.value?.loading != true &&
            model.workLimitController.state.value?.loading != true && model.batchController.state.value?.loading != true &&
            model.payrollController.state.value?.loading != true && model.adjustmentController.state.value?.loading != true
        }
        assertNull(model.state.value.error)
    }
    private fun home() { qa.nav("home");idle() }
    private fun homeClick(text: String) { home();tag("home-list").performScrollToNode(hasText(text));compose.onNodeWithText(text).performClick();idle() }
    private fun back() { compose.onNodeWithContentDescription(qa.text(R.string.back)).performClick();idle() }
    private fun start() {
        assumeTrue(qa.args.getString("visualAcceptance") == "true")
        assertEquals("0.14.1", BuildConfig.VERSION_NAME); assertEquals(16,BuildConfig.VERSION_CODE)
        idle()
        if(model.state.value.boot != null) { home();qa.logout() }
        qa.waitFor(R.string.sign_in)
        tag("login-artwork").assertExists();shot("login")
        qa.login(qa.arg("role"));idle()
        assertEquals(qa.arg("role"),model.state.value.boot!!.membership!!.role)
        assertEquals(qa.arg("companyId"),model.state.value.boot!!.company!!.id)
        tag("home-artwork").assertExists();tag("home-welcome").assertIsDisplayed();shot("today")
        record("login-today", "live-authorized")
    }
    private fun finish() {
        home();qa.nav("profile");compose.onNodeWithText(qa.arg("${qa.arg("role")}Email")).assertExists();shot("profile")
        qa.logout();qa.waitFor(R.string.sign_in);record("logout", "session-cleared")
        assertNull((compose.activity.application as WorkPassApplication).sessionStore.get("cookies:" + qa.api().server.toString()))
        val value=buildJsonObject { put("packageVersion",BuildConfig.VERSION_NAME);put("versionCode",BuildConfig.VERSION_CODE);put("sdk",Build.VERSION.SDK_INT);put("locale",Locale.getDefault().toLanguageTag());put("role",qa.arg("role"));put("serverCandidate","C3-3228");put("scope","native read/navigation only; writes are separate acceptance cases");put("modules",JsonArray(rows)) }
        File(compose.activity.getExternalFilesDir(null),"qa-visual-${qa.arg("attempt")}.json").writeText(value.toString())
    }
    @Test fun liveRoleModuleNavigationAndVisualStates() {
        start()
        val state=model.state.value;val boot=state.boot!!;val cap=boot.capabilities;val linked=boot.membership!!.personId!=null
        if(cap.canReadTime){
            qa.nav("time");idle();assertEquals(Destination.TIME,model.state.value.destination)
            record("timesheets","read",model.state.value.timePage.total);shot("time")
            if(model.state.value.timePage.items.isEmpty()){tag("time-list").performScrollToNode(hasTestTag("workspace-empty"));tag("empty-artwork").assertExists();shot("empty-timesheets")}
        }else{tag("nav-time").assertDoesNotExist();record("timesheets","no-entry-by-capability")}
        if(cap.canReadPeople && boot.membership.role!="employee") {qa.nav("people");idle();record("people","read",model.state.value.peoplePage.total);shot("people")}
        else{tag("nav-people").assertDoesNotExist();record("people","no-entry-by-capability")}
        if(linked || state.leaveConfiguration?.canReview==true){
            qa.nav("leave");idle();record("leave-requests","read",model.state.value.leavePage.total);shot("leave")
            if(linked){
                tag("leave-tab-balances").performClick();idle();assertNotNull(model.state.value.leaveBalances);record("leave-balances","read");shot("balances")
                tag("leave-tab-calendar").performClick();idle();assertNotNull(model.state.value.leaveCalendar);record("leave-calendar","read");shot("leave-calendar")
                tag("leave-holidays").performClick();idle();assertNull(model.holidayController.state.value?.error);assertNotNull(model.holidayController.state.value?.configuration);record("public-holidays","read");shot("holidays");tag("holiday-back").performClick();idle()
            }
        }else{tag("nav-leave").assertDoesNotExist();record("leave-requests","no-entry-by-capability")}
        home();tag("home-list").performScrollToNode(hasTestTag("home-work-quantities"));tag("home-work-quantities").performClick();idle()
        val quantity=model.quantityController.state.value!!
        val quantityProbe=runCatching { runBlocking { qa.api().quantityConfiguration(qa.arg("companyId")) } }
        quantityProbe.exceptionOrNull()?.let { assertTrue(it is ApiException);assertEquals(403,(it as ApiException).status) }
        val quantityConfig=quantityProbe.getOrNull()
        if(quantityConfig==null || (quantityConfig.personId==null && !quantityConfig.canReadTeam)){
            assertEquals("unavailable",quantity.error);assertTrue(quantity.unavailable);assertNull(quantity.configuration);assertEquals(0,quantity.records.total);record("work-quantities","unavailable-by-capability",0)
        }else{assertNull(quantity.error);assertNotNull(quantity.configuration);record("work-quantities","read",quantity.records.total)}
        shot("quantities");tag("quantity-back").performClick();idle()
        homeClick(label("Entitlements and leave revocations","权益与请假撤销"))
        val entitlement=model.entitlementController.state.value!!
        if(entitlement.error!=null){
            val denied=runCatching { runBlocking { qa.api().entitlementConfiguration(qa.arg("companyId")) } }.exceptionOrNull()
            assertTrue(denied is ApiException);assertEquals(403,(denied as ApiException).status);assertEquals("unavailable",entitlement.error);assertNull(entitlement.configuration);assertEquals(0,entitlement.accounts.total);record("entitlements","unavailable-by-capability",0)
        }else{assertNotNull(entitlement.configuration);record("entitlements","read",entitlement.accounts.total)}
        shot("entitlements");back()
        if(state.attendanceConfiguration?.canRead==true){
            homeClick(label("Attendance · clock / break / corrections","原始考勤 · 打卡 / 休息 / 补卡"));assertNotNull(model.attendanceController.state.value?.configuration)
            for(tabName in listOf("clock","events","days","corrections","queue")){tag("attendance-tab-$tabName").performScrollTo().performClick();idle();assertNull(model.attendanceController.state.value?.error);record("attendance-$tabName","read");shot("attendance-$tabName")}
            compose.onNodeWithText(label("Back","返回")).performClick();idle()
        }else record("attendance","no-entry-by-capability")
        if(state.scheduleConfiguration?.canRead==true){
            homeClick(qa.text(R.string.schedule_title));assertNotNull(model.state.value.schedule?.configuration);record("schedule","read");shot("schedule");tag("schedule-back").performClick();idle()
        }else record("schedule","no-entry-by-capability")
        if("time.write" in boot.permissions){
            homeClick(label("Bulk timesheets","批量工时"));assertNull(model.batchController.state.value?.error);assertNotNull(model.batchController.state.value?.configuration);record("bulk-timesheets","read");shot("bulk-timesheets");compose.onNodeWithText(label("Back","返回")).performClick();idle()
            qa.nav("time");tag("time-list").performScrollToNode(hasTestTag("time-limit-requests"));tag("time-limit-requests").performClick();idle();assertNull(model.workLimitController.state.value?.error);record("work-limit-exceptions","read");shot("work-limits");tag("limit-back").performClick();idle()
        }else record("bulk-timesheets","no-entry-by-capability")
        if(cap.canReadPayroll){
            homeClick(qa.text(R.string.view_payroll));assertNull(model.payrollController.state.value?.error);assertNotNull(model.payrollController.state.value?.configuration);record("payroll","read");shot("payroll")
            tag("payroll-list").performScrollToNode(hasTestTag("payroll-adjustments"));tag("payroll-adjustments").performClick();idle();assertNull(model.adjustmentController.state.value?.error);assertNotNull(model.adjustmentController.state.value?.configuration);record("payroll-adjustments","read");shot("payroll-adjustments")
        }else record("payroll","no-entry-by-capability")
        home();qa.inbox();idle();record("inbox","read",model.state.value.inboxPage.total);shot("inbox")
        finish()
    }
    @Test fun loginHomeAndEmptyStateAtCurrentDisplaySettings(){
        start();qa.nav("time");idle();compose.onNodeWithContentDescription(qa.text(R.string.previous_month)).performClick();idle();assertTrue(model.state.value.timePage.items.isEmpty());tag("time-list").performScrollToNode(hasTestTag("workspace-empty"));tag("empty-artwork").assertIsDisplayed();shot("empty-timesheets");record("empty-timesheets","real-empty-list");finish()
    }
    @Test fun publishedScheduleSourceAndPlanForecastNavigation(){
        start();homeClick(qa.text(R.string.schedule_title));assertNotNull(model.state.value.schedule?.monthData)
        tag("schedule-list").performScrollToNode(hasTestTag("schedule-planning"));tag("schedule-planning").performClick();idle()
        assertNull(model.planningController.state.value?.error);assertNotNull(model.planningController.state.value?.forecast)
        record("personal-plan-forecast","read");shot("plan-forecast");tag("planning-back").performClick();idle()
        tag("schedule-list").performScrollToNode(hasTestTag("schedule-roster"));tag("schedule-roster").performClick();idle()
        assertNull(model.rosterController.state.value?.error);assertNotNull(model.rosterController.state.value?.day)
        record("schedule-source","read");shot("schedule-source");tag("roster-back").performClick();idle()
        tag("schedule-list").performScrollToNode(hasTestTag("schedule-history"));tag("schedule-history").performClick();idle()
        assertNull(model.rosterController.state.value?.error);record("schedule-history","read",model.rosterController.state.value!!.history.total);shot("schedule-history");tag("roster-back").performClick();idle()
        tag("schedule-back").performClick();idle();finish()
    }

}
