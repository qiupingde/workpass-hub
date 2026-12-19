package com.workpasshub.android

import com.workpasshub.android.data.LeaveFormatCapabilities
import com.workpasshub.android.data.LeavePreview
import com.workpasshub.android.data.LeaveSegment
import com.workpasshub.android.data.LeaveDraft
import com.workpasshub.android.data.LeaveYearBreakdown
import com.workpasshub.android.data.LeavePage
import com.workpasshub.android.data.LeaveRequest
import com.workpasshub.android.data.entitlement.LeaveRevocation
import com.workpasshub.android.data.rosterDisplaySegments
import com.workpasshub.android.data.validateFor
import org.junit.Assert.*
import org.junit.Test

class RosterLeaveDisplayTest {
 @Test fun validatesCapabilityPolicyAndCrossMidnightSegments() {
  val segments=listOf(LeaveSegment("2030-01-07",1320,1440,120,"2030-01-07"),LeaveSegment("2030-01-08",0,60,60,"2030-01-07"))
  val preview=LeavePreview(managed=true,canSubmit=false,calculationMode="roster",policyId="p",durationMinutes=180,segments=segments)
  val capable=LeaveFormatCapabilities(fixedAvailable=true,rosterRead=true)
  assertEquals(segments,rosterDisplaySegments(preview,capable,"roster","p"))
  val yearEnd=listOf(LeaveSegment("2030-01-01",0,60,60,"2029-12-31"))
  val yearPreview=preview.copy(durationMinutes=60,segments=yearEnd)
  assertEquals(yearEnd,rosterDisplaySegments(yearPreview,capable,"roster","p"))
  assertNull(rosterDisplaySegments(yearPreview.copy(segments=listOf(yearEnd[0].copy(date="2030-01-02"))),capable,"roster","p"))
  assertNull(rosterDisplaySegments(yearPreview.copy(segments=listOf(yearEnd[0].copy(date="2029-12-30"))),capable,"roster","p"))
  assertNull(rosterDisplaySegments(preview,capable.copy(rosterRead=false),"roster","p"))
  assertNull(rosterDisplaySegments(preview,capable,"fixed","p"))
  assertNull(rosterDisplaySegments(preview,capable,"roster","other"))
  assertNull(rosterDisplaySegments(preview.copy(durationMinutes=179),capable,"roster","p"))
  assertNull(rosterDisplaySegments(preview.copy(segments=listOf(segments[0].copy(businessDate="2030-02-30"))),capable,"roster","p"))
  assertNull(rosterDisplaySegments(preview.copy(segments=listOf(segments[0],segments[0].copy(startMinute=1380,chargeMinutes=60))),capable,"roster","p"))
  val draft=LeaveDraft(policyId="p",startOn="2030-01-07",endOn="2030-01-07")
  val submitCap=capable.copy(rosterSubmit=true,rosterPolicyIds=listOf("p"))
  yearPreview.validateFor(draft.copy(startOn="2029-12-31",endOn="2029-12-31"),submitCap,"roster")
  yearPreview.copy(yearBreakdown=listOf(LeaveYearBreakdown(2030,60,120))).validateFor(draft,submitCap,"roster")
  assertTrue(runCatching { yearPreview.copy(yearBreakdown=listOf(LeaveYearBreakdown(2030,59,120))).validateFor(draft,submitCap,"roster") }.isFailure)
  val row=LeaveRequest(id="r",personId="p1",leaveType="annual",startOn="2029-12-31",endOn="2029-12-31",reason="Synthetic",status="approved",version=2,calculationMode="roster",policyId="p",durationMinutes=60,segments=yearEnd)
  LeavePage(items=listOf(row)).validateRosterV2()
  assertTrue(runCatching { LeavePage(items=listOf(row)).validateFixedOnly() }.isFailure)
  val revoke=LeaveRevocation(id="v",requestId="r",personId="p1",personName="Synthetic",version=1,status="pending",requestedBy="p1",requestedAt=0,reason="Synthetic",reviewedAt=null,reviewReason=null,leaveStartOn="2029-12-31",leaveEndOn="2029-12-31",coverageMinutes=60,refund=null,refundDestination="balance",expiredRefundTicks=null,canReview=true,canCancel=false,blockers=emptyList(),calculationMode="roster",segments=yearEnd)
  revoke.validate(capability=capable)
  assertTrue(runCatching { revoke.copy(segments=listOf(yearEnd[0].copy(date="2030-01-02"))).validate(capability=capable) }.isFailure)
  preview.validateFor(draft,submitCap,"roster")
  assertTrue(runCatching { preview.validateFor(draft,submitCap.copy(rosterSubmit=false),"roster") }.isFailure)
  assertTrue(runCatching { preview.validateFor(draft,submitCap.copy(rosterPolicyIds=listOf("other")),"roster") }.isFailure)
  assertTrue(runCatching { preview.copy(segments=listOf(segments[0].copy(businessDate=null))).validateFor(draft,submitCap,"roster") }.isFailure)
 }
}
