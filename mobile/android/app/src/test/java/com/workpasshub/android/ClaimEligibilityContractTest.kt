package com.workpasshub.android

import com.workpasshub.android.data.*
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test

class ClaimEligibilityContractTest {
    private val key = ClaimEligibilityKey("tenant-a", 7, "person-a", "travel", "2026-10-29", "policy-a", 3, "SGD", 5)
    private val json = Json
    private fun response() = json.parseToJsonElement("""{"personId":"person-a","policyId":"policy-a","policyRevision":3,"currency":"SGD","eligible":true,"perClaim":{"mode":"limited","cents":0},"buckets":[{"bucket":"2026-10","mode":"limited","grantedCents":0,"reservedCents":0,"spentCents":0,"availableCents":0},{"bucket":"2026","mode":"unlimited","grantedCents":null,"reservedCents":10,"spentCents":5,"availableCents":null}]}""").jsonObject
    private fun change(key:String,value:JsonElement)=JsonObject(response() + (key to value))
    @Test fun zeroUnlimitedAndUnsetAreDistinct() {
        val parsed=parseClaimEligibility(response(),key,"SGD")
        assertEquals(0L,parsed.perClaim.cents);assertEquals(0L,parsed.buckets[0].availableCents);assertNull(parsed.buckets[1].availableCents)
        val unset=response().toMutableMap();unset["perClaim"]=buildJsonObject {put("mode","unset")}
        assertEquals("unset",parseClaimEligibility(JsonObject(unset),key,"SGD").perClaim.mode)
    }
    @Test fun identitiesAndSelectionNeverReuseOldValues() {
        val data=parseClaimEligibility(response(),key,"SGD");val saved=ClaimEligibilitySnapshot(key,data)
        assertEquals(data,saved.forKey(key))
        val variants=listOf(key.copy(company="tenant-b"),key.copy(ticket=8),key.copy(person="person-b"),key.copy(category="medical"),key.copy(date="2026-11-01"),key.copy(policyId="policy-b"),key.copy(policyRevision=4),key.copy(currency="USD"),key.copy(revision=6))
        variants.forEach {assertNull(saved.forKey(it))};assertNull(saved.forKey(null))
        for (input in listOf(change("personId",JsonPrimitive("other")),change("policyId",JsonPrimitive("other")),change("policyRevision",JsonPrimitive(4)),change("currency",JsonPrimitive("USD")),change("eligible",JsonPrimitive("true"))))
            assertThrows(IllegalArgumentException::class.java){parseClaimEligibility(input,key,"SGD")}
    }
    @Test fun malformedAndMismatchedPeriodsFailClosed() {
        val invalids=listOf(
            response().minus("buckets").let(::JsonObject),
            change("buckets",json.parseToJsonElement("""[{"bucket":"2026-11","mode":"unlimited","grantedCents":null,"reservedCents":0,"spentCents":0,"availableCents":null}]""")),
            change("perClaim",json.parseToJsonElement("""{"mode":"limited"}""")),
            change("perClaim",json.parseToJsonElement("""{"mode":"unlimited","cents":0}""")),
            change("buckets",json.parseToJsonElement("""[{"bucket":"2026-10","mode":"limited","grantedCents":10,"reservedCents":3,"spentCents":4,"availableCents":4},{"bucket":"2026","mode":"unlimited","grantedCents":null,"reservedCents":0,"spentCents":0,"availableCents":null}]""")),
            change("buckets",json.parseToJsonElement("""[{"bucket":"2026-10","mode":"limited","grantedCents":0,"reservedCents":-1,"spentCents":0,"availableCents":0},{"bucket":"2026","mode":"unlimited","grantedCents":null,"reservedCents":0,"spentCents":0,"availableCents":null}]"""))
        )
        invalids.forEach { assertThrows(Exception::class.java){parseClaimEligibility(it,key,"SGD")} }
        assertThrows(IllegalArgumentException::class.java){parseClaimEligibility(response(),key.copy(date="2026-02-30"),"SGD")}
    }
}
