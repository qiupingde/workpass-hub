package com.workpasshub.android.data

import java.time.LocalDate
import java.util.Currency
import kotlinx.serialization.json.*

/** Validate every field before an allowance can be presented or acted upon. */
data class ClaimAllowanceLimit(val mode: String, val cents: Long?)
data class ClaimAllowanceBucket(val bucket: String, val mode: String, val grantedCents: Long?, val reservedCents: Long, val spentCents: Long, val availableCents: Long?)
data class ClaimEligibility(val eligible: Boolean, val currency: String, val perClaim: ClaimAllowanceLimit, val buckets: List<ClaimAllowanceBucket>)
data class ClaimEligibilityKey(val company: String, val ticket: Long, val person: String, val category: String, val date: String, val policyId: String, val policyRevision: Int, val currency: String, val revision: Int)
data class ClaimEligibilitySnapshot(val key: ClaimEligibilityKey, val data: ClaimEligibility)
fun ClaimEligibilitySnapshot?.forKey(key: ClaimEligibilityKey?): ClaimEligibility? = if (key != null && this?.key == key) this.data else null

private fun JsonObject.requiredString(key: String): String {
    val item = this[key] as? JsonPrimitive ?: error("invalid eligibility")
    require(item.isString)
    return item.content
}
private fun JsonObject.requiredLong(key: String): Long {
    val item = this[key] as? JsonPrimitive ?: error("invalid eligibility")
    require(!item.isString && item.content.matches(Regex("0|[1-9][0-9]*")))
    return item.longOrNull?.takeIf { it >= 0 } ?: error("invalid eligibility")
}
private fun JsonObject.nullableLong(key: String): Long? {
    require(containsKey(key))
    return if (this[key] is JsonNull) null else requiredLong(key)
}
private fun JsonObject.requiredBoolean(key: String): Boolean {
    val item = this[key] as? JsonPrimitive ?: error("invalid eligibility")
    require(!item.isString && item.content in listOf("true", "false"))
    return item.boolean
}
private fun mode(value: String): String = value.also { require(it in listOf("limited", "unlimited", "unset")) }

fun parseClaimEligibility(element: JsonElement, key: ClaimEligibilityKey, expectedCurrency: String): ClaimEligibility {
    require(runCatching { LocalDate.parse(key.date).toString() == key.date }.getOrDefault(false))
    val obj = element as? JsonObject ?: error("invalid eligibility")
    require(obj.requiredString("personId") == key.person && obj.requiredString("policyId") == key.policyId)
    require(obj.requiredLong("policyRevision") == key.policyRevision.toLong() && key.policyRevision > 0)
    val currency = obj.requiredString("currency")
    require(currency.matches(Regex("[A-Z]{3}")) && currency == expectedCurrency && expectedCurrency == key.currency)
    require(Currency.getInstance(currency).defaultFractionDigits in 0..3)
    val per = obj["perClaim"] as? JsonObject ?: error("invalid eligibility")
    val perMode = mode(per.requiredString("mode"))
    val perCents = if (perMode == "limited") per.requiredLong("cents") else {
        require(!per.containsKey("cents")); null
    }
    val rawBuckets = obj["buckets"] as? JsonArray ?: error("invalid eligibility")
    require(rawBuckets.size == 2)
    val buckets = rawBuckets.mapIndexed { index, value ->
        val bucket = value as? JsonObject ?: error("invalid eligibility")
        val period = bucket.requiredString("bucket")
        require(period == if (index == 0) key.date.take(7) else key.date.take(4))
        val bucketMode = mode(bucket.requiredString("mode"))
        val granted = bucket.nullableLong("grantedCents")
        val available = bucket.nullableLong("availableCents")
        val reserved = bucket.requiredLong("reservedCents")
        val spent = bucket.requiredLong("spentCents")
        if (bucketMode == "limited") {
            require(granted != null && available != null)
            val expected = if (reserved >= granted || spent >= granted - reserved) 0 else granted - reserved - spent
            require(available == expected)
        } else require(granted == null && available == null)
        ClaimAllowanceBucket(period, bucketMode, granted, reserved, spent, available)
    }
    return ClaimEligibility(obj.requiredBoolean("eligible"), currency, ClaimAllowanceLimit(perMode, perCents), buckets)
}
