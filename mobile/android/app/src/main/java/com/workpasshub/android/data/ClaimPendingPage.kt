package com.workpasshub.android.data

import kotlinx.serialization.json.*
import java.util.Currency

internal data class ClaimPageCursor(val createdAt: Long, val id: String)
internal data class ClaimPendingPage(val items: List<JsonObject>, val nextCursor: ClaimPageCursor?)
private val claimIdentifier = Regex("^[a-zA-Z0-9_.:-]{1,120}$")
private const val MAX_SAFE_INTEGER = 9007199254740991L
private fun strictBoolean(obj: JsonObject, key: String): Boolean? {
    val value = obj[key] as? JsonPrimitive ?: return null
    return if (value.isString) null else value.booleanOrNull
}
internal fun canReadOwnClaims(capabilities: JsonObject, personId: String): Boolean =
    personId.isNotEmpty() && if (capabilities.containsKey("readOwn")) strictBoolean(capabilities, "readOwn") == true else true
internal fun resolveClaimView(requested: String, personId: String, capabilities: JsonObject): String {
    val own = canReadOwnClaims(capabilities, personId)
    val pending = canReadPendingClaims(capabilities)
    val finance = canReadFinanceClaims(capabilities)
    return when {
        requested == "own" && own -> "own"
        requested == "review" && pending -> "review"
        requested == "finance" && finance -> "finance"
        own -> "own"
        finance -> "finance"
        else -> "review"
    }
}
internal fun canReadPendingClaims(capabilities: JsonObject): Boolean =
    if (capabilities.containsKey("readPending")) strictBoolean(capabilities, "readPending") == true
    else strictBoolean(capabilities, "review") == true
internal fun canPagePendingClaims(capabilities: JsonObject): Boolean =
    strictBoolean(capabilities, "pendingPagination") == true
internal fun canPageOwnClaims(capabilities: JsonObject): Boolean =
    strictBoolean(capabilities, "ownPagination") == true
internal fun canReadFinanceClaims(capabilities: JsonObject): Boolean =
    strictBoolean(capabilities, "pay") == true
internal fun canPageFinanceClaims(capabilities: JsonObject): Boolean =
    strictBoolean(capabilities, "financePagination") == true
private fun stringField(obj: JsonObject, key: String): String {
    val value = obj[key] as? JsonPrimitive ?: throw IllegalArgumentException("invalid_response")
    require(value.isString)
    return value.content
}
private fun integerField(obj: JsonObject, key: String): Long {
    val value = obj[key] as? JsonPrimitive ?: throw IllegalArgumentException("invalid_response")
    require(!value.isString)
    return value.longOrNull ?: throw IllegalArgumentException("invalid_response")
}

private fun validCurrency(value: String): Boolean = runCatching {
    value.matches(Regex("[A-Z]{3}")) && Currency.getInstance(value).defaultFractionDigits in 0..3
}.getOrDefault(false)
internal data class ClaimFinanceAmounts(val currency: String, val paidCents: Int, val allocatedCents: Int)
internal fun claimFinanceAmounts(value: JsonObject): ClaimFinanceAmounts? = runCatching {
    val currency = stringField(value, "currency")
    val total = integerField(value, "amountCents")
    val paid = integerField(value, "paidCents")
    val allocated = integerField(value, "allocatedCents")
    require(validCurrency(currency) && total in 1..1_000_000_000L && paid in 0..total && allocated in 0..(total-paid))
    ClaimFinanceAmounts(currency, paid.toInt(), allocated.toInt())
}.getOrNull()

/** Fail closed on cross-company, malformed, repeated, or out-of-order pages. */
internal fun parseClaimPendingPage(value: JsonElement, company: String, previous: ClaimPageCursor?): ClaimPendingPage =
    parseClaimPage(value, company, previous, null, false)
internal fun parseClaimOwnPage(value: JsonElement, company: String, person: String, previous: ClaimPageCursor?): ClaimPendingPage {
    require(claimIdentifier.matches(person))
    return parseClaimPage(value, company, previous, person, false)
}
internal fun parseClaimFinancePage(value: JsonElement, company: String, previous: ClaimPageCursor?): ClaimPendingPage =
    parseClaimPage(value, company, previous, null, true)
private fun parseClaimPage(value: JsonElement, company: String, previous: ClaimPageCursor?, ownPerson: String?, finance: Boolean): ClaimPendingPage {
    val page = value as? JsonObject ?: throw IllegalArgumentException("invalid_response")
    require(stringField(page, "companyId") == company)
    if (ownPerson != null) require(stringField(page, "personId") == ownPerson)
    val entries = (page["items"] as? JsonArray)?.map { it as? JsonObject ?: throw IllegalArgumentException("invalid_response") } ?: throw IllegalArgumentException("invalid_response")
    require(entries.size <= 20)
    val keys = entries.map { row ->
        val id = stringField(row, "id")
        val person = stringField(row, "personId")
        val created = integerField(row, "createdAt")
        require(claimIdentifier.matches(id) && claimIdentifier.matches(person) && created in 0..MAX_SAFE_INTEGER)
        if (ownPerson != null) require(person == ownPerson)
        val status = stringField(row, "status")
        if (finance) require(integerField(row, "amountCents") in 1..1_000_000_000L && validCurrency(stringField(row, "currency")))
        require(if (finance) status in setOf("approved", "partially_paid", "paid") else if (ownPerson == null) status == "submitted" else status in setOf("draft", "submitted", "approved", "rejected", "withdrawn", "partially_paid", "paid"))
        ClaimPageCursor(created, id)
    }
    fun before(a: ClaimPageCursor, b: ClaimPageCursor) = a.createdAt < b.createdAt || (a.createdAt == b.createdAt && a.id < b.id)
    require(keys.zipWithNext().all { (a,b) -> before(b,a) })
    require(previous == null || keys.all { before(it, previous) })
    val rawNext = page["nextCursor"] ?: throw IllegalArgumentException("invalid_response")
    val next = if (rawNext is JsonNull) null else {
        val obj = rawNext as? JsonObject ?: throw IllegalArgumentException("invalid_response")
        val created = integerField(obj, "createdAt")
        val id = stringField(obj, "id")
        require(created in 0..MAX_SAFE_INTEGER && claimIdentifier.matches(id))
        ClaimPageCursor(created, id).also { require(entries.size == 20 && it == keys.last()) }
    }
    return ClaimPendingPage(entries, next)
}
