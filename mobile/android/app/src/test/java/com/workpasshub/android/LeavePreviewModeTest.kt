package com.workpasshub.android

import com.workpasshub.android.data.requireFixedLeaveObject
import com.workpasshub.android.data.requireFixedLeavePage
import kotlinx.serialization.json.Json
import com.workpasshub.android.data.LeaveConfiguration
import com.workpasshub.android.data.LeavePolicy
import com.workpasshub.android.data.LeavePolicyDefinition
import com.workpasshub.android.data.LeaveCalculationDefinition
import com.workpasshub.android.data.LeavePage
import com.workpasshub.android.data.LeaveRequest
import com.workpasshub.android.data.LeaveCalendar
import com.workpasshub.android.data.LeaveCalendarItem
import com.workpasshub.android.data.LeaveDraft
import com.workpasshub.android.data.LeavePreview
import com.workpasshub.android.data.LeaveSegment
import com.workpasshub.android.data.validateFor
import org.junit.Assert.*
import org.junit.Test

class LeavePreviewModeTest {
 @Test fun unsupportedRosterNeverPassesFixedPreviewValidation() {
  val draft=LeaveDraft();val fixed=LeavePreview(managed=false,canSubmit=false,durationMinutes=60,segments=listOf(LeaveSegment("2030-01-07",540,600,60)))
  fixed.validateFor(draft);fixed.copy(calculationMode="fixed").validateFor(draft)
  assertTrue(runCatching{fixed.copy(calculationMode="roster").validateFor(draft)}.isFailure)
  assertTrue(runCatching{fixed.copy(calculationMode="future").validateFor(draft)}.isFailure)
  assertTrue(runCatching{fixed.copy(segments=listOf(LeaveSegment("2030-01-07",540,600,60,"2030-01-07"))).validateFor(draft)}.isFailure)
 }
 @Test fun rawPayloadRejectsCoercionOfUnknownModesBeforeDecoding() {
  fun obj(s:String)=Json.parseToJsonElement(s)
  requireFixedLeaveObject(obj("""{"managed":true,"segments":[{"businessDate":null}]}"""))
  requireFixedLeavePage(obj("""{"items":[{"calculationMode":"fixed"}]}"""))
  for (raw in listOf("""{"calculationMode":null}""", """{"calculationMode":"roster"}""", """{"segments":[{"businessDate":"2030-01-07"}]}""", """{"segments":null}""")) assertTrue(runCatching{requireFixedLeaveObject(obj(raw))}.isFailure)
  assertTrue(runCatching{requireFixedLeavePage(obj("""{"items":[{"calculationMode":"roster"}]}"""))}.isFailure)
 }
 @Test fun unsupportedPublishedPoliciesCannotBeSelectedAsFixed() {
  val old=LeavePolicyDefinition(code="a",name="Annual",leaveType="annual",dailyMinutes=480,dayStartTime="09:00",entitlementMode="manual")
  val fixed=LeavePolicy(id="a",key="a",revision=1,version=1,status="published",isCurrent=true,definition=old)
  val roster=fixed.copy(id="b",key="b",definition=old.copy(calculation=LeaveCalculationDefinition(mode="roster")))
  val future=fixed.copy(id="c",key="c",definition=old.copy(calculation=LeaveCalculationDefinition(mode="future")))
  val config=LeaveConfiguration(managed=true,policies=listOf(fixed,roster,future))
  assertEquals(listOf("a"),config.availablePolicies.map{it.id});assertTrue(config.hasUnsupportedPolicies)
  assertTrue(config.copy(policies=listOf(roster)).availablePolicies.isEmpty())
 }
 @Test fun listAndCalendarRejectExplicitNewerFormats() {
  val row=LeaveRequest(id="r",personId="p",leaveType="annual",startOn="2030-01-07",endOn="2030-01-07",reason="test",status="pending",version=1)
  LeavePage(items=listOf(row)).validateFixedOnly()
  assertTrue(runCatching{LeavePage(items=listOf(row.copy(calculationMode="roster"))).validateFixedOnly()}.isFailure)
  assertTrue(runCatching{LeavePage(items=listOf(row.copy(segments=listOf(LeaveSegment("2030-01-07",540,600,60,"2030-01-07"))))).validateFixedOnly()}.isFailure)
  val item=LeaveCalendarItem(id="r",personId="p",personName="Worker",startOn="2030-01-07",endOn="2030-01-07",status="pending")
  LeaveCalendar(month="2030-01",timezone="UTC",items=listOf(item)).validateFixedOnly()
  assertTrue(runCatching{LeaveCalendar(month="2030-01",timezone="UTC",items=listOf(item.copy(calculationMode="roster"))).validateFixedOnly()}.isFailure)
 }
}
