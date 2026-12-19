package com.workpasshub.android

import com.workpasshub.android.data.LeaveRequest
import com.workpasshub.android.data.entitlement.EntitlementPolicyReference
import com.workpasshub.android.i18n.configuredText
import com.workpasshub.android.ui.displayPolicyName
import kotlinx.serialization.json.Json
import org.junit.Assert.*
import org.junit.Test

class LeavePolicyDisplayTest {
    private val json = Json { ignoreUnknownKeys = true }
    @Test fun requestSnapshotsUseTheirTranslationsAndOldRequestsRemainReadable() {
        val raw = """{"id":"leave","personId":"p","leaveType":"unpaid","startOn":"2030-01-01","endOn":"2030-01-01","reason":"synthetic","status":"approved","version":1,"policyName":"原名","policyNameTranslations":{"en":"Unpaid leave","bn":"বিনা বেতনে ছুটি"}}"""
        val request = json.decodeFromString<LeaveRequest>(raw)
        assertEquals("Unpaid leave", request.displayPolicyName("en-SG"))
        assertEquals("বিনা বেতনে ছুটি", request.displayPolicyName("bn"))
        assertEquals("原名", request.displayPolicyName("th"))
        assertEquals("原名", request.copy(policyNameTranslations = emptyMap()).displayPolicyName("en"))
        assertNull(request.copy(policyName = null).displayPolicyName("en"))
    }
    @Test fun entitlementReferenceAcceptsTranslationsAndLegacyResponse() {
        val raw = """{"id":"p","key":"k","code":"S","name":"原名","revision":1,"unit":"minute","ticksPerUnit":1,"entitlementMode":"manual","funding":{"kind":"entitlement_lots","unit":"minute"}}"""
        val old = json.decodeFromString<EntitlementPolicyReference>(raw)
        assertEquals("原名", configuredText(old.name, old.nameTranslations, "en"))
        val translated = json.decodeFromString<EntitlementPolicyReference>(raw.dropLast(1) + ",\"nameTranslations\":{\"en\":\"Paid leave\"}}")
        assertEquals("Paid leave", configuredText(translated.name, translated.nameTranslations, "en"))
    }
}
