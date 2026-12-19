package com.workpasshub.android

import com.workpasshub.android.data.canReadPendingClaims
import com.workpasshub.android.data.canReadOwnClaims
import com.workpasshub.android.data.resolveClaimView
import com.workpasshub.android.data.canReadFinanceClaims
import com.workpasshub.android.data.canPageFinanceClaims
import com.workpasshub.android.data.parseClaimFinancePage
import com.workpasshub.android.data.claimFinanceAmounts
import com.workpasshub.android.data.canPageOwnClaims
import com.workpasshub.android.data.parseClaimOwnPage
import com.workpasshub.android.data.canPagePendingClaims
import com.workpasshub.android.data.ClaimPageCursor
import com.workpasshub.android.data.parseClaimPendingPage
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test

class ClaimPendingPageTest {
    private fun entry(id: String, person: String = "person-1", at: Long = 1000) = buildJsonObject {
        put("id", id); put("personId", person); put("createdAt", at); put("status", "submitted")
    }
    private fun page(rows: List<JsonObject>, company: String = "company-a", cursor: JsonElement = JsonNull) = buildJsonObject {
        put("companyId", company); put("items", JsonArray(rows)); put("nextCursor", cursor)
    }
    private fun cursor(id: String, at: Long = 1000) = buildJsonObject { put("id", id); put("createdAt", at) }
    @Test fun permissionsAndOldServerFallbackAreExplicit() {
        assertTrue(canReadPendingClaims(buildJsonObject { put("readPending", true); put("review", false) }))
        assertFalse(canReadPendingClaims(buildJsonObject { put("readPending", false); put("review", true) }))
        assertTrue(canReadPendingClaims(buildJsonObject { put("review", true) }))
        assertFalse(canReadPendingClaims(buildJsonObject { put("readPending", "true"); put("review", true) }))
        assertTrue(canPagePendingClaims(buildJsonObject { put("pendingPagination", true) }))
        assertFalse(canPagePendingClaims(buildJsonObject { put("pendingPagination", "true") }))
        assertFalse(canPagePendingClaims(buildJsonObject { }))
        assertTrue(canPageOwnClaims(buildJsonObject { put("ownPagination", true) }))
        assertFalse(canPageOwnClaims(buildJsonObject { put("ownPagination", "true") }))
        assertFalse(canPageOwnClaims(buildJsonObject { }))
        assertTrue(canReadFinanceClaims(buildJsonObject { put("pay", true) }))
        assertFalse(canReadFinanceClaims(buildJsonObject { put("pay", "true") }))
        assertTrue(canPageFinanceClaims(buildJsonObject { put("financePagination", true) }))
        assertFalse(canPageFinanceClaims(buildJsonObject { put("financePagination", "true") }))
        assertFalse(canPageFinanceClaims(buildJsonObject { }))
        val restricted = buildJsonObject { put("readOwn", false); put("readPending", false); put("pay", true) }
        assertFalse(canReadOwnClaims(restricted, "person-1"))
        assertEquals("finance", resolveClaimView("own", "person-1", restricted))
        assertTrue(canReadOwnClaims(buildJsonObject { }, "person-1"))
        assertFalse(canReadOwnClaims(buildJsonObject { put("readOwn", "true") }, "person-1"))
        assertEquals("review", resolveClaimView("review", "", buildJsonObject {put("readPending",true)}))

    }
    @Test fun validPagesKeepTheServerCursorAndTiesInOrder() {
        val rows = (20 downTo 1).map { entry("id-%02d".format(it)) }
        val first = parseClaimPendingPage(page(rows, cursor = cursor("id-01")), "company-a", null)
        assertEquals(20, first.items.size); assertEquals(ClaimPageCursor(1000, "id-01"), first.nextCursor)
        val last = parseClaimPendingPage(page(listOf(entry("id-00"))), "company-a", first.nextCursor)
        assertEquals(1, last.items.size); assertNull(last.nextCursor)
    }
    @Test fun financePagesAcceptOnlyAuthorizedShapeStatusesAndValidMoney() {
        fun financial(id:String, status:String) = JsonObject(entry(id) + mapOf("status" to JsonPrimitive(status), "amountCents" to JsonPrimitive(1200), "currency" to JsonPrimitive("SGD")))
        val rows = listOf(financial("id-03","approved"), financial("id-02","partially_paid"), financial("id-01","paid"))
        assertEquals(3, parseClaimFinancePage(page(rows), "company-a", null).items.size)
        assertThrows(Exception::class.java) { parseClaimFinancePage(page(rows), "other", null) }
        assertThrows(Exception::class.java) { parseClaimFinancePage(page(listOf(financial("id-01","submitted"))), "company-a", null) }
        assertThrows(Exception::class.java) { parseClaimFinancePage(page(listOf(JsonObject(rows[0] + ("amountCents" to JsonPrimitive("1200"))))), "company-a", null) }
        assertThrows(Exception::class.java) { parseClaimFinancePage(page(listOf(JsonObject(rows[0] + ("currency" to JsonPrimitive("XXX"))))), "company-a", null) }
        val detail = JsonObject(rows[0] + mapOf("paidCents" to JsonPrimitive(200), "allocatedCents" to JsonPrimitive(300)))
        assertEquals(200, claimFinanceAmounts(detail)?.paidCents)
        assertEquals(300, claimFinanceAmounts(detail)?.allocatedCents)
        assertNull(claimFinanceAmounts(JsonObject(detail - "paidCents")))
        assertNull(claimFinanceAmounts(JsonObject(detail + ("paidCents" to JsonPrimitive("200")))))
        assertNull(claimFinanceAmounts(JsonObject(detail + ("allocatedCents" to JsonPrimitive(1100)))))
    }
    @Test fun ownPagesRequireTheSameEmployeeAndAllowOwnStatuses() {
        val row = JsonObject(entry("id-01") + ("status" to JsonPrimitive("approved")))
        val own = JsonObject(page(listOf(row)) + ("personId" to JsonPrimitive("person-1")))
        assertEquals(1, parseClaimOwnPage(own, "company-a", "person-1", null).items.size)
        assertThrows(Exception::class.java) { parseClaimOwnPage(own, "company-a", "person-2", null) }
        assertThrows(Exception::class.java) { parseClaimOwnPage(own, "other", "person-1", null) }
        val mixed = JsonObject(page(listOf(entry("id-01", person = "person-2"))) + ("personId" to JsonPrimitive("person-1")))
        assertThrows(Exception::class.java) { parseClaimOwnPage(mixed, "company-a", "person-1", null) }
        val unknown = JsonObject(page(listOf(JsonObject(row + ("status" to JsonPrimitive("unknown"))))) + ("personId" to JsonPrimitive("person-1")))
        assertThrows(Exception::class.java) { parseClaimOwnPage(unknown, "company-a", "person-1", null) }
    }
    @Test fun wrongCompanyMalformedRowsAndStalePagesFailClosed() {
        val valid = entry("id-01")
        val invalids = listOf(
            page(listOf(valid), company = "other"),
            page(listOf(entry("id-01", person = ""))),
            page(listOf(valid, valid)),
            page(listOf(entry("id-01"), entry("id-02"))),
            page(listOf(valid), cursor = cursor("id-01")),
            page(listOf(valid), cursor = buildJsonObject { put("createdAt", -1); put("id", "id-01") }),
            buildJsonObject { put("companyId", "company-a"); put("items", JsonArray(emptyList())) },
            page(listOf(JsonObject(valid + ("id" to JsonPrimitive(123))))),
            page(listOf(JsonObject(valid + ("createdAt" to JsonPrimitive("1000"))))),
            page(listOf(JsonObject(valid + ("status" to JsonPrimitive("approved")))))
        )
        invalids.forEach { assertThrows(Exception::class.java) { parseClaimPendingPage(it, "company-a", null) } }
        assertThrows(Exception::class.java) { parseClaimPendingPage(page(listOf(valid)), "company-a", ClaimPageCursor(1000, "id-01")) }
    }
}
