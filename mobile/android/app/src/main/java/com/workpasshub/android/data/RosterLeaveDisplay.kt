package com.workpasshub.android.data

import java.time.LocalDate
import java.time.temporal.ChronoUnit

/** Presentation validation only: authorization and source proofs remain server responsibilities. */
internal fun rosterDisplaySegments(preview: LeavePreview, capability: LeaveFormatCapabilities, policyMode: String?, expectedPolicyId: String): List<LeaveSegment>? = runCatching {
 require(capability.rosterRead && policyMode == "roster" && expectedPolicyId.isNotBlank())
 require(preview.calculationMode == "roster" && preview.policyId == expectedPolicyId && preview.durationMinutes > 0 && preview.segments.size in 1..256)
 val segments=preview.segments.sortedWith(compareBy<LeaveSegment> { it.date }.thenBy { it.startMinute })
 segments.forEach { s ->
  val date=LocalDate.parse(s.date);val business=LocalDate.parse(requireNotNull(s.businessDate))
  require(date.toString()==s.date && business.toString()==s.businessDate && ChronoUnit.DAYS.between(business,date) in 0L..1L)
  require(s.startMinute>=0 && s.endMinute<=1440 && s.endMinute>s.startMinute && s.chargeMinutes==s.endMinute-s.startMinute)
 }
 require(segments.zipWithNext().none { (a,b)->a.date==b.date && a.endMinute>b.startMinute })
 require(segments.sumOf { it.chargeMinutes.toLong() }==preview.durationMinutes.toLong())
 segments
}.getOrNull()
