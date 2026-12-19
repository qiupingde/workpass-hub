package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.data.ApiException
import com.workpasshub.android.data.WorkPassApi
import com.workpasshub.android.data.attendance.*
import com.workpasshub.android.ui.WorkPassViewModel
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class LiveAttendanceEmploymentQaTest {
 @get:Rule val compose=createAndroidComposeRule<MainActivity>()
 private val qa by lazy{QaUi(compose)}
 private val model by lazy{compose.runOnIdle{ViewModelProvider(compose.activity)[WorkPassViewModel::class.java]}}
 private val c get()=model.attendanceController
 private fun tag(name:String)=compose.onNodeWithTag(name)
 private fun ready(){compose.waitUntil(100_000){!model.state.value.loading&&!model.state.value.busy&&c.state.value?.loading!=true};assertNull(model.state.value.error);assertNull(c.state.value?.error)}
 private fun login(number:String){tag("login-employee-number").performTextReplacement(number);tag("login-password").performTextReplacement(qa.arg("password"));tag("login-password").performImeAction();compose.waitUntil(100_000){!model.state.value.loading&&!model.state.value.busy&&(model.state.value.boot!=null||model.state.value.error!=null)};ready()}
 private fun month(person:String){compose.runOnIdle{model.openAttendance()};ready();tag("attendance-tab-days").performClick();ready();compose.runOnIdle{c.selectMonth("2026-10")};ready();if(c.state.value?.personId!=person){compose.runOnIdle{c.selectPerson(person)};ready()};compose.waitUntil(100_000){c.state.value?.days?.month=="2026-10"}}
 private fun day(date:String){tag("attendance-days").performScrollToNode(hasTestTag("attendance-day-$date"));tag("attendance-day-$date").performClick();ready()}
 private fun row(date:String)=c.state.value!!.days!!.days.single{it.businessDate==date}
 private fun api()=WorkPassApi((compose.activity.application as WorkPassApplication).sessionStore,BuildConfig.DEFAULT_SERVER_URL,true)
 @Test fun employmentBoundariesPreserveEvidenceAndDoNotDiscloseToForeman(){
  if(model.tenantLogin.state.value.selected!=null)tag("login-change-company").performScrollTo().performClick()
  tag("login-company-search").performTextReplacement("JOURNEY2026");compose.waitUntil(90_000){model.tenantLogin.state.value.searched||model.tenantLogin.state.value.searchFailed};assertFalse(model.tenantLogin.state.value.searchFailed)
  tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick();login("WK-1001");assertEquals("employee",model.state.value.boot!!.membership!!.role)
  month(qa.arg("personId"))
  for(date in listOf("2026-10-20","2026-10-26")){val d=row(date);assertEquals(false,d.employmentInScope);assertNull(d.expectedMinutes);assertFalse(d.anomalyCodes.contains("absence_candidate"))}
  for(date in listOf("2026-10-21","2026-10-23")){val d=row(date);assertEquals(true,d.employmentInScope);assertTrue(d.anomalyCodes.contains("absence_candidate"))}
  for(date in listOf("2026-10-19","2026-10-27")){val d=row(date);assertEquals(1,d.eventCount);assertTrue(d.anomalyCodes.contains("missing_out"));assertFalse(d.anomalyCodes.contains("absence_candidate"))}
  day("2026-10-20");compose.onNodeWithText(compose.activity.getString(R.string.attendance_outside_employment)).assertExists();qa.screenshot("attendance-outside-employee")
  compose.runOnIdle{c.backDetail()};ready();day("2026-10-21");assertEquals(true,c.state.value!!.day!!.employmentInScope);qa.screenshot("attendance-first-day")
  compose.runOnIdle{c.backDetail()};ready();tag("attendance-tab-events").performClick();ready();tag("attendance-events").performScrollToNode(hasTestTag("attendance-open-${qa.arg("beforeId")}"));tag("attendance-open-${qa.arg("beforeId")}").performClick();ready();assertEquals(qa.arg("beforeId"),c.state.value!!.event!!.id);qa.screenshot("attendance-evidence-before")
  val denied=runCatching {runBlocking{api().attendanceRead<AttendanceMonth>(qa.arg("companyId"),"days",mapOf("personId" to qa.arg("otherPersonId"),"month" to "2026-10"))}}.exceptionOrNull();assertTrue("employee must not read another person: $denied",denied is ApiException && denied.status in listOf(403,404))
  compose.runOnIdle{model.closeAttendance()};ready();qa.logout();login("SUP-1001");assertEquals("foreman",model.state.value.boot!!.membership!!.role);month(qa.arg("personId"))
  assertNull(row("2026-10-20").employmentInScope);assertNull(row("2026-10-20").expectedMinutes);assertFalse(row("2026-10-20").anomalyCodes.contains("absence_candidate"));assertTrue(row("2026-10-21").anomalyCodes.contains("absence_candidate"));assertEquals(1,row("2026-10-19").eventCount)
  day("2026-10-20");compose.onNodeWithText(compose.activity.getString(R.string.attendance_outside_employment)).assertDoesNotExist();qa.screenshot("attendance-outside-foreman")
  val other=runCatching {runBlocking{api().attendanceRead<AttendanceMonth>(qa.arg("companyId"),"days",mapOf("personId" to qa.arg("otherPersonId"),"month" to "2026-10"))}}.exceptionOrNull();assertTrue("foreman must not read unrelated person: $other",other is ApiException && other.status in listOf(403,404))
  val foreign=runCatching {runBlocking{api().attendanceRead<AttendanceMonth>(qa.arg("secondCompanyId"),"days",mapOf("personId" to qa.arg("personId"),"month" to "2026-10"))}}.exceptionOrNull();assertTrue("foreman must not read foreign tenant: $foreign",foreign is ApiException && foreign.status in listOf(403,404))
 }
}
