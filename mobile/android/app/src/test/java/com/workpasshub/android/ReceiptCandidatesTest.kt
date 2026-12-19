package com.workpasshub.android

import com.workpasshub.android.data.receiptCandidates
import org.junit.Assert.*
import org.junit.Test

class ReceiptCandidatesTest {
    @Test fun extractsOnlyLabelledCandidatesWithoutReturningRawText() {
        val result = receiptCandidates("SYNTHETIC SHOP\nDATE: 2030-01-07\nRECEIPT NO: QA-12345\nTOTAL SGD 28.50\nCARD 1234567812345678")
        assertEquals(listOf("2030-01-07"), result.dates)
        assertEquals(listOf("QA-12345"), result.numbers)
        assertEquals("28.50", result.totals.single().amount)
        assertEquals("SGD", result.totals.single().currency)
        assertFalse(result.toString().contains("1234567812345678"))
    }
    @Test fun refusesAmbiguousAndInvalidValues() {
        val result = receiptCandidates("DATE: 03/04/2030\nDATE: 2030-02-31\nTOTAL 1,234\nTOTAL 1.234\nTOTAL XYZ 28.50\nTOTAL 0")
        assertTrue(result.dates.isEmpty()); assertTrue(result.totals.isEmpty())
        assertEquals(listOf("2030-01-28"), receiptCandidates("DATE: 28/01/2030").dates)
    }
    @Test fun boundsInputAndCandidates() {
        assertThrows(IllegalArgumentException::class.java) { receiptCandidates("a".repeat(20_001)) }
        assertEquals(10, receiptCandidates((1..20).joinToString("\n") { "RECEIPT NO: R$it" }).numbers.size)
    }
}
