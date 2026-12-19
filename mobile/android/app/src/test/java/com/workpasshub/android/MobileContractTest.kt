package com.workpasshub.android

import com.workpasshub.android.data.*
import kotlinx.serialization.json.Json
import org.junit.Assert.*
import org.junit.Test
import com.workpasshub.android.i18n.configuredText

class MobileContractTest {
    private val json = Json { ignoreUnknownKeys = true; coerceInputValues = true }
    @Test fun policyAvailabilityIsAdvisoryAndOldPoliciesStillDecode() {
        val policy = json.decodeFromString<LeavePolicy>("""{"id":"p","key":"k","revision":1,"version":2,"status":"published","isCurrent":true,"definition":{"code":"A","name":"Annual","leaveType":"annual","dailyMinutes":480,"dayStartTime":"09:00","entitlementMode":"manual"},"availability":{"asOf":"2026-10-29","reasons":["waiting_period"]}}""")
        assertEquals(listOf("waiting_period"), policy.availability?.reasons)
        assertEquals("2026-10-29", policy.availability?.asOf)
        val old = json.decodeFromString<LeavePolicy>("""{"id":"p","key":"k","revision":1,"version":2,"status":"published","isCurrent":true,"definition":{"code":"A","name":"Annual","leaveType":"annual","dailyMinutes":480,"dayStartTime":"09:00","entitlementMode":"manual"}}""")
        assertNull(old.availability)
    }
    @Test fun workflowNamesUseTranslationsAndLegacySnapshotsFallBack() {
        val preview = json.decodeFromString<LeavePreview>("""{"managed":true,"canSubmit":true,"durationMinutes":480,"workflowName":"Leave flow","workflowNameTranslations":{"zh":"请假流程"},"routeName":"Short","workflowMatch":{"routeIndex":1,"routeName":"Short","routeNameTranslations":{"zh":"短假路线"},"fallback":true,"mode":"all"},"stages":[{"index":1,"name":"Review","nameTranslations":{"zh":"主管审批"},"mode":"any","status":"current"}]}""")
        assertEquals("请假流程", configuredText(preview.workflowName!!, preview.workflowNameTranslations, "zh"))
        assertEquals("短假路线", configuredText(preview.workflowMatch!!.routeName, preview.workflowMatch.routeNameTranslations, "zh"))
        assertEquals("主管审批", configuredText(preview.stages[0].name, preview.stages[0].nameTranslations, "zh"))
        assertEquals("Review", configuredText(preview.stages[0].name, preview.stages[0].nameTranslations, "ta"))
        val old = json.decodeFromString<LeaveApprovalStage>("""{"index":1,"name":"Review","mode":"any","status":"current"}""")
        assertEquals("Review", configuredText(old.name, old.nameTranslations, "zh"))
    }
    @Test fun tenantPolicyTranslationsUseEmployeeLanguageOrOriginal() {
        val definition = json.decodeFromString<LeavePolicyDefinition>("""{"code":"A","name":"Annual","leaveType":"annual","dailyMinutes":480,"dayStartTime":"09:00","entitlementMode":"manual","nameTranslations":{"zh":"年假","bn":"বার্ষিক ছুটি"}}""")
        assertEquals("年假", configuredText(definition.name, definition.nameTranslations, "zh-SG"))
        assertEquals("বার্ষিক ছুটি", configuredText(definition.name, definition.nameTranslations, "bn"))
        assertEquals("Annual", configuredText(definition.name, definition.nameTranslations, "th"))
        val legacy = json.decodeFromString<LeavePolicyDefinition>("""{"code":"A","name":"Annual","leaveType":"annual","dailyMinutes":480,"dayStartTime":"09:00","entitlementMode":"manual"}""")
        assertEquals("Annual", configuredText(legacy.name, legacy.nameTranslations, "zh"))
    }
    @Test fun bootstrapKeepsServerPermissionsAndEmployeeBinding() {
        val boot = json.decodeFromString<Bootstrap>("""{"user":{"id":"u","name":"Worker","email":"worker@example.invalid"},"companies":[{"id":"c","name":"Demo"}],"company":{"id":"c","name":"Demo"},"membership":{"id":"m","role":"employee","personId":"p"},"permissions":["self.read"],"capabilities":{"canRecordTime":false,"canReviewTime":false,"canReadOwnPayroll":true,"canReadPayroll":true,"canReadTime":true},"profile":{"id":"p","fullName":"Worker","personnelCode":"E001"}}""")
        assertEquals("p", boot.membership?.personId)
        assertFalse(boot.capabilities.canRecordTime)
        assertTrue(boot.capabilities.canReadPayroll)
    }
    @Test fun noCompanyDoesNotInventAccess() {
        val boot = json.decodeFromString<Bootstrap>("""{"user":{"id":"u"},"companies":[],"company":null,"membership":null,"profile":null,"capabilities":null,"summary":null}""")
        assertNull(boot.company)
        assertFalse(boot.capabilities.canRecordTime)
    }
    @Test fun payrollApprovedIsSeparateFromAmountPaid() {
        val row = json.decodeFromString<Payroll>("""{"id":"pay","period":"2026-10","status":"approved","grossCents":100000,"otherDeductionsCents":10000,"allocatedCents":5000,"paidCents":20000,"netCents":87500,"unpaidCents":67500}""")
        // Approved snapshots are authoritative even when current fields yield a different formula.
        assertEquals(87500L, row.netCents)
        assertEquals(67500L, row.unpaidCents)
        assertEquals(20000L, row.paidCents)
    }
    @Test fun faceApprovalAndClockSessionAreIndependent() {
        val face = json.decodeFromString<FaceState>("""{"capabilities":{"configured":true,"recognitionReady":true,"livenessAvailable":false},"profile":{"id":"f","status":"pending","version":1},"clock":{"openSession":null},"recentPunches":[]}""")
        assertEquals("pending", face.profile?.status)
        assertNull(face.clock.openSession)
        assertFalse(face.capabilities.livenessAvailable)
    }
}
