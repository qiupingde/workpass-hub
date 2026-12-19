package com.workpasshub.android

import com.workpasshub.android.ui.*
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test

class ClaimFxEntryTest {
    @Test fun usesCurrencyPrecisionAndRequiresConfirmationAndReference() {
        val fx = ClaimFxEntry("JPY", "100", "0.90", "Synthetic reference", true)
        val result = claimFxForEntry(fx, "SGD")!!
        assertEquals(100L, result["denominator"]!!.jsonPrimitive.long)
        assertEquals(90L, result["numerator"]!!.jsonPrimitive.long)
        assertNull(claimFxForEntry(fx.copy(confirmed = false), "SGD"))
        assertNull(claimFxForEntry(fx.copy(reference = " "), "SGD"))
        assertNull(claimFxForEntry(fx.copy(target = "0.001"), "SGD"))
        assertNull(claimFxForEntry(fx.copy(currency = "ZZZ"), "SGD"))
        val kwd = claimFxForEntry(ClaimFxEntry("KWD", "1.000", "4.10", "Synthetic", true), "SGD")!!
        assertEquals(1000L, kwd["denominator"]!!.jsonPrimitive.long)
        assertEquals(410L, kwd["numerator"]!!.jsonPrimitive.long)
    }

    @Test fun foreignDraftRoundTripsWithoutChangingRatioOrAttachments() {
        val draft = Json.parseToJsonElement("""{"purpose":"Travel","duplicateAcknowledgment":"old","receipts":[{"occurredOn":"2026-10-29","merchant":"Taxi","receiptNumber":"A","originalCurrency":"JPY","originalCents":1500,"entryMode":"manual","confirmedFields":true,"attachmentIds":["file-a"],"fx":{"numerator":90,"denominator":100,"confirmed":true,"reference":"Synthetic"}}]}""").jsonObject
        assertTrue(editableClaimDraft(draft, "SGD"))
        val row = claimEditRows(draft, "SGD").single()
        val result = buildClaimEditedDraft(draft, "Travel", listOf(row), "SGD")!!
        assertEquals(draft["receipts"], result["receipts"])
        assertNull(result["duplicateAcknowledgment"])
        assertNull(buildClaimEditedDraft(draft, "Travel", listOf(row.copy(fxEntry = row.fxEntry.copy(confirmed = false))), "SGD"))
        assertNull(buildClaimEditedDraft(draft, "Travel", listOf(row.copy(confirmed = false)), "SGD"))
    }
}
