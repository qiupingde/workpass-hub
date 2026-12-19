package com.workpasshub.android

import com.workpasshub.android.data.*
import com.workpasshub.android.ui.leaveHalfLabelResource
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.*
import okhttp3.CookieJar
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.*
import org.junit.Test

class LeaveManagementContractTest {
    private val json = Json { ignoreUnknownKeys = true }
    private val hourly = LeaveDraft(policyId = "policy-one", unit = "hours", startOn = "2026-11-03", endOn = "2026-11-03", startTime = "09:00", endTime = "10:30", reason = "Private family reason")

    @Test fun halfDayLabelsFollowExplicitServerPolicyAndOldPoliciesRemainFixed() {
        val old = json.decodeFromString<LeavePolicyDefinition>("""{"code":"A","name":"Annual","leaveType":"annual","dailyMinutes":480,"dayStartTime":"09:00","entitlementMode":"manual"}""")
        val roster = json.decodeFromString<LeavePolicyDefinition>("""{"code":"A","name":"Annual","leaveType":"annual","dailyMinutes":480,"dayStartTime":"09:00","entitlementMode":"manual","calculation":{"mode":"roster","publicHolidays":"exclude","breaks":"exclude","restDays":"exclude","halfDay":"paid_minutes"}}""")
        assertNull(old.calculation)
        assertEquals(R.string.leave_half_am, leaveHalfLabelResource(old.calculation, "am"))
        assertEquals(R.string.leave_half_pm, leaveHalfLabelResource(old.calculation, "pm"))
        assertEquals(R.string.leave_half_roster_first, leaveHalfLabelResource(roster.calculation, "am"))
        assertEquals(R.string.leave_half_roster_second, leaveHalfLabelResource(roster.calculation, "pm"))
    }

    @Test fun partialRequestsCannotSilentlyBecomeMultiDayOrLegacyRequests() {
        assertNull(LeaveValidation.validate(hourly))
        assertEquals("leave_partial_single_date", LeaveValidation.validate(hourly.copy(endOn = "2026-11-04")))
        assertEquals("leave_policy_required", LeaveValidation.validate(hourly.copy(policyId = null)))
        assertEquals("leave_invalid_hours", LeaveValidation.validate(hourly.copy(endTime = "08:30")))
        assertEquals("leave_invalid_hours", LeaveValidation.validate(hourly.copy(startTime = "9:00")))
        assertNull(LeaveValidation.validate(hourly.copy(startTime = "23:30", endTime = "24:00")))
        assertEquals("leave_invalid_hours", LeaveValidation.validate(hourly.copy(startTime = "24:00", endTime = "24:00")))
        assertEquals("leave_invalid_hours", LeaveValidation.validate(hourly.copy(endTime = "24:01")))
        assertNull(LeaveValidation.validate(hourly.copy(unit = "half_day", halfDay = "pm")))
        assertEquals("leave_invalid_half", LeaveValidation.validate(hourly.copy(unit = "half_day", halfDay = "all")))
    }

    @Test fun previewNeedsNoPrivateReasonButSubmissionDoes() {
        assertNull(LeaveValidation.validate(hourly.copy(reason = ""), requireReason = false))
        assertEquals("leave_reason_required", LeaveValidation.validate(hourly.copy(reason = "")))
        assertFalse(hourly.applicationFields().containsKey("reason"))
        assertFalse(hourly.applicationFields().containsKey("idempotencyKey"))
        assertFalse(hourly.submission().containsKey("durationMinutes"))
        assertFalse(hourly.submission().containsKey("approvers"))
        assertEquals(hourly.idempotencyKey, hourly.submission()["idempotencyKey"]?.jsonPrimitive?.content)
    }

    @Test fun oldSubmissionsKeepTheirOriginalSchemaAndManagedUnitsDoNotSendStaleFields() {
        assertEquals(setOf("leaveType", "startOn", "endOn", "reason", "idempotencyKey"), LeaveDraft(reason = "Study").submission().keys)
        val half = hourly.copy(unit = "half_day", halfDay = "pm").submission()
        assertEquals("pm", half["halfDay"]?.jsonPrimitive?.content)
        assertFalse(half.containsKey("startTime"))
        assertFalse(half.containsKey("endTime"))
        val day = hourly.copy(unit = "day").submission()
        assertFalse(day.containsKey("halfDay")); assertFalse(day.containsKey("startTime"))
        assertFalse(day.containsKey("yearBreakdownFormat"))
        assertEquals("v1", hourly.submission(previewFingerprint = "x", yearBreakdownFormat = true)["yearBreakdownFormat"]?.jsonPrimitive?.content)
    }

    @Test fun previewUsesTheRealReadEndpointAndDoesNotLeakReasonIntoUrls() = runBlocking {
        MockWebServer().use { server ->
            server.start(java.net.InetAddress.getByName("127.0.0.1"), 0)
            server.enqueue(MockResponse().setBody("""{"code":0,"data":{"managed":true,"canSubmit":false,"blockers":["Insufficient balance"],"durationMinutes":90,"availableMinutes":30,"segments":[],"stages":[]}}"""))
            val api = WorkPassApi("http://127.0.0.1:${server.port}/", CookieJar.NO_COOKIES)
            val preview = api.previewLeave("company-a", hourly)
            assertFalse(preview.canSubmit); assertEquals(90, preview.durationMinutes); assertEquals(30, preview.availableMinutes)
            val request = server.takeRequest()
            assertEquals("GET", request.method)
            assertEquals("/api/hr/leave-management", request.requestUrl?.encodedPath)
            assertEquals("preview", request.requestUrl?.queryParameter("view"))
            assertEquals("company-a", request.requestUrl?.queryParameter("companyId"))
            assertEquals("09:00", request.requestUrl?.queryParameter("startTime"))
            assertNull(request.requestUrl?.queryParameter("reason"))
            assertNull(request.getHeader("X-WorkPass-Leave-Year-Breakdown"))
            server.enqueue(MockResponse().setBody("""{"code":0,"data":{"managed":true,"canSubmit":false,"durationMinutes":90,"segments":[],"stages":[]}}"""))
            api.previewLeave("company-a", hourly, rosterV2 = true)
            val rosterRequest = server.takeRequest()
            assertEquals("roster-v2", rosterRequest.getHeader("X-WorkPass-Leave-Format"))
            assertEquals("v1", rosterRequest.getHeader("X-WorkPass-Leave-Year-Breakdown"))
        }
    }

    @Test fun namedReviewerAbilityIsServerProvidedEvenWithoutAnHrRole() {
        val configuration = json.decodeFromString<LeaveConfiguration>("""{"managed":true,"canManage":false,"canReview":true,"personId":"p","policies":[],"calendar":{"timezone":"Asia/Singapore","holidays":[],"workingDates":[],"version":1},"workflows":[],"approvers":[],"people":[]}""")
        assertTrue(configuration.canReview); assertFalse(configuration.canManage)
        val legacy = json.decodeFromString<LeaveConfiguration>("""{"managed":false,"personId":"p","policies":[]}""")
        assertFalse(legacy.managed); assertTrue(legacy.availablePolicies.isEmpty())
    }

    @Test fun balanceAndCalendarRequestsAlwaysCarryCompanyScopeAndNoOtherPersonId() = runBlocking {
        MockWebServer().use { server ->
            server.start(java.net.InetAddress.getByName("127.0.0.1"), 0)
            val api = WorkPassApi("http://127.0.0.1:${server.port}/", CookieJar.NO_COOKIES)
            server.enqueue(MockResponse().setBody("""{"code":0,"data":{"managed":false,"canReview":false,"personId":"self","policies":[]}}"""))
            api.leaveConfiguration("company-a")
            assertEquals("configuration", server.takeRequest().requestUrl?.queryParameter("view"))
            server.enqueue(MockResponse().setBody("""{"code":0,"data":{"year":2027,"personId":"self","items":[]}}"""))
            assertEquals(2027, api.leaveBalances("company-a", 2027).year)
            val balances = server.takeRequest().requestUrl!!
            assertEquals("company-a", balances.queryParameter("companyId"))
            assertEquals("2027", balances.queryParameter("year"))
            assertNull(balances.queryParameter("personId"))
            server.enqueue(MockResponse().setBody("""{"code":0,"data":{"month":"2027-01","timezone":"Asia/Singapore","items":[]}}"""))
            assertEquals("2027-01", api.leaveCalendar("company-a", "2027-01").month)
            val calendar = server.takeRequest().requestUrl!!
            assertEquals("company-a", calendar.queryParameter("companyId"))
            assertEquals("2027-01", calendar.queryParameter("month"))
            assertNull(calendar.queryParameter("personId"))
        }
    }

    @Test fun calendarFiltersStayCompanyScopedAndRestrictTeamDays() = runBlocking {
        MockWebServer().use { server ->
            server.start(java.net.InetAddress.getByName("127.0.0.1"), 0)
            server.enqueue(MockResponse().setBody("""{"code":0,"data":{"month":"2027-01","timezone":"Asia/Singapore","teams":[{"id":"team-a","name":"Team A"}],"items":[{"id":"r","personId":"p","personName":"A","startOn":"2027-01-04","endOn":"2027-01-06","status":"approved","teamVisibleDates":["2027-01-05"],"segments":[]}]}}"""))
            val api = WorkPassApi("http://127.0.0.1:${server.port}/", CookieJar.NO_COOKIES)
            val result = api.leaveCalendar("company-a", "2027-01", "sick", "team-a")
            val query = server.takeRequest().requestUrl!!
            assertEquals("company-a", query.queryParameter("companyId")); assertEquals("sick", query.queryParameter("leaveType")); assertEquals("team-a", query.queryParameter("teamId"))
            assertEquals("team-a", result.teams!!.single().id)
            assertFalse(result.items.single().covers("2027-01-04")); assertTrue(result.items.single().covers("2027-01-05")); assertFalse(result.items.single().covers("2027-01-06"))
            assertFalse(result.items.single().copy(teamVisibleDates = emptyList()).covers("2027-01-05"))
        }
    }

    @Test fun intermediateApprovalRemainsPendingAndPreservesFrozenStages() {
        val row = json.decodeFromString<LeaveRequest>("""{"id":"r","personId":"p","leaveType":"annual","startOn":"2026-11-03","endOn":"2026-11-03","reason":"Study","status":"pending","version":2,"managed":true,"durationMinutes":240,"currentStep":2,"stepCount":2,"policyRevision":1,"workflowRevision":3,"canReview":false,"stages":[{"index":0,"name":"Supervisor","mode":"any","status":"completed","approvers":[{"userId":"supervisor","name":"Test supervisor","decision":"approved","reason":"Coverage arranged","decidedAt":1793650000000}]},{"index":1,"name":"HR","mode":"all","status":"current","approvers":[{"userId":"hr","name":"Test HR","decision":"pending"}]}]}""")
        assertEquals("pending", row.status); assertEquals(2, row.currentStep); assertFalse(row.canReview)
        assertEquals("approved", row.stages.first().approvers.single().decision)
        assertEquals("pending", row.stages.last().approvers.single().decision)
        assertEquals(3, row.workflowRevision)
    }

    @Test fun balanceUsesServerAvailableAmountIncludingDueAccrualWithoutRecalculation() {
        val balances = json.decodeFromString<LeaveBalances>("""{"year":2026,"personId":"p","canManage":false,"items":[{"personId":"p","personName":"Test employee","policyId":"policy-one","policyKey":"annual","policyName":"Annual","policyCode":"ANNUAL","year":2026,"dailyMinutes":480,"grantedMinutes":480,"accruedMinutes":0,"adjustedMinutes":0,"reservedMinutes":240,"usedMinutes":0,"accrualDueMinutes":120,"availableMinutes":360,"version":4,"ledger":[]}]}""")
        assertEquals(360, balances.items.single().availableMinutes)
        assertEquals(120, balances.items.single().accrualDueMinutes)
    }

    @Test fun calendarUsesChargedDatesAndCannotRetainCoworkerReasons() {
        val item = json.decodeFromString<LeaveCalendarItem>("""{"id":"r","personId":"other","personName":"Test coworker","leaveType":"annual","startOn":"2026-11-06","endOn":"2026-11-09","status":"approved","reason":"must never be displayed","segments":[{"date":"2026-11-06","startMinute":540,"endMinute":1020,"chargeMinutes":480},{"date":"2026-11-09","startMinute":540,"endMinute":1020,"chargeMinutes":480}]}""")
        assertTrue(item.covers("2026-11-06")); assertFalse(item.covers("2026-11-07")); assertTrue(item.covers("2026-11-09"))
        assertFalse(json.encodeToString(item).contains("reason"))
    }
}
