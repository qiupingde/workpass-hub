package com.workpasshub.android

import com.workpasshub.android.ui.parseClaimFxReview
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.*
import org.junit.Test

class ClaimFxReviewTest {
    private fun receipt(original: Long, numerator: Long, denominator: Long, confirmed: Boolean) = Json.parseToJsonElement(
        """{"originalCents":$original,"originalCurrency":"JPY","fx":{"numerator":$numerator,"denominator":$denominator,"confirmed":$confirmed,"reference":"Synthetic"}}"""
    ).jsonObject

    @Test fun ratioUsesMinorUnitsAndMatchesServerRounding() {
        val review = parseClaimFxReview(receipt(1500, 9, 10, true))!!
        assertEquals(1350, review.convertedMinor)
        assertEquals(10L, review.denominator)
        assertEquals(9L, review.numerator)
        assertEquals(137, parseClaimFxReview(receipt(1001, 41, 300, true))!!.convertedMinor)
        assertEquals(1, parseClaimFxReview(receipt(1, 1, 2, true))!!.convertedMinor)
    }

    @Test fun unconfirmedOrInvalidDataDoesNotPresentAConvertedAmount() {
        assertNull(parseClaimFxReview(receipt(1500, 9, 10, false))!!.convertedMinor)
        assertNull(parseClaimFxReview(receipt(1500, 9, 0, true)))
        assertNull(parseClaimFxReview(receipt(1_000_000_001, 9, 10, true)))
        assertNull(parseClaimFxReview(Json.parseToJsonElement("""{"fx":{"confirmed":true}}""").jsonObject))
        assertNull(parseClaimFxReview(Json.parseToJsonElement("""{"originalCents":1500,"fx":{"numerator":9,"denominator":10,"confirmed":"true","reference":"Synthetic"}}""").jsonObject))
        assertNull(parseClaimFxReview(receipt(1_000_000_000, 1_000_000_000, 1, true))!!.convertedMinor)
    }
}
