package com.workpasshub.android

import com.workpasshub.android.ui.payroll.PayrollDateDisplay
import com.workpasshub.android.data.payroll.PayrollWindowPeriod
import org.junit.Assert.*
import org.junit.Test
import java.time.Instant
import java.util.TimeZone

class PayrollDateDisplayTest {
    @Test fun legacyManualCoverageIsUnknownInBothRepresentations() {
        val legacy = PayrollWindowPeriod("legacy_month", null, "2026-11-01", "2026-11-30", "2026-11", null, listOf("2026-11"), "Asia/Singapore", null)
        assertTrue(PayrollDateDisplay.coverageUnknown("legacy_manual", null))
        assertTrue(PayrollDateDisplay.coverageUnknown("legacy_manual", legacy))
        assertFalse(PayrollDateDisplay.coverageUnknown("source", null))
        assertFalse(PayrollDateDisplay.coverageUnknown("legacy_manual", legacy.copy(kind = "adjustment_payable")))
        assertFalse(PayrollDateDisplay.coverageUnknown("source", legacy.copy(kind = "regular_window")))
    }
    @Test fun dateOnlyDoesNotShiftWhenDeviceTimeZoneChanges() {
        val previous = TimeZone.getDefault()
        try {
            val values = listOf("Pacific/Kiritimati", "America/Los_Angeles", "UTC").map { zone ->
                TimeZone.setDefault(TimeZone.getTimeZone(zone))
                PayrollDateDisplay.date("2024-02-29", "zh")
            }
            assertEquals(listOf("2024年2月29日", "2024年2月29日", "2024年2月29日"), values)
        } finally { TimeZone.setDefault(previous) }
    }

    @Test fun allEightChosenLanguagesUseGregorianYearAndThaiCalendarCannotOverrideIt() {
        val tags = listOf("en", "zh", "bn", "ms", "th", "hi", "my", "ta")
        tags.forEach { tag ->
            val date = requireNotNull(PayrollDateDisplay.date("2026-10-28", tag))
            val month = requireNotNull(PayrollDateDisplay.month("2026-10", tag))
            assertTrue("Gregorian date year in $tag", date.contains("2026"))
            assertTrue("Gregorian month year in $tag", month.contains("2026"))
            assertFalse(date.contains("2569"))
            assertFalse(month.contains("2569"))
        }
        assertEquals("2026年10月", PayrollDateDisplay.month("2026-10", "zh"))
        assertEquals("October 2026", PayrollDateDisplay.month("2026-10", "en"))
        assertNotEquals(PayrollDateDisplay.date("2026-10-28", "en"), PayrollDateDisplay.date("2026-10-28", "th"))
        assertEquals(PayrollDateDisplay.date("2026-10-28", "th-TH"), PayrollDateDisplay.date("2026-10-28", "th-TH-u-ca-buddhist"))
    }

    @Test fun fullMonthIsNamedOnlyWhenCoverageIsTheExactCalendarMonth() {
        assertEquals("2026年10月", PayrollDateDisplay.period("2026-10-01", "2026-10-31", languageTag = "zh"))
        assertEquals("2024年2月", PayrollDateDisplay.period("2024-02-01", "2024-02-29", languageTag = "zh"))
        assertEquals("2026年10月1日—31日", PayrollDateDisplay.period("2026-10-01", "2026-10-31", false, "zh"))
        assertEquals("2026年10月2日—31日", PayrollDateDisplay.period("2026-10-02", "2026-10-31", languageTag = "zh"))
        assertEquals(PayrollDateDisplay.date("2026-10-28", "zh"), PayrollDateDisplay.period("2026-10-28", "2026-10-28", languageTag = "zh"))
    }

    @Test fun crossMonthAndYearPeriodsKeepBothFullBoundaries() {
        assertEquals("2026年10月31日 — 2026年11月1日", PayrollDateDisplay.period("2026-10-31", "2026-11-01", languageTag = "zh"))
        assertEquals("2026年12月31日 — 2027年1月1日", PayrollDateDisplay.period("2026-12-31", "2027-01-01", languageTag = "zh"))
        assertNull(PayrollDateDisplay.period("2026-11-01", "2026-10-31", languageTag = "zh"))
    }

    @Test fun timestampUsesExplicitCompanyZoneIncludingDayAndDstBoundary() {
        val instant = Instant.parse("2026-10-28T01:30:45.123Z").toEpochMilli()
        assertEquals("2026年10月28日 09:30", PayrollDateDisplay.instant(instant, "Asia/Singapore", languageTag = "zh"))
        assertEquals("2026年10月27日 18:30", PayrollDateDisplay.instant(instant, "America/Los_Angeles", languageTag = "zh"))
        assertEquals("2026年10月28日 09:30 (Asia/Singapore, UTC+08:00)", PayrollDateDisplay.instant(instant, "Asia/Singapore", true, "zh"))
        val dstBefore = Instant.parse("2026-03-08T06:30:00Z").toEpochMilli()
        val dstAfter = Instant.parse("2026-03-08T07:30:00Z").toEpochMilli()
        assertEquals("2026年3月8日 01:30 (America/New_York, UTC-05:00)", PayrollDateDisplay.instant(dstBefore, "America/New_York", true, "zh"))
        assertEquals("2026年3月8日 03:30 (America/New_York, UTC-04:00)", PayrollDateDisplay.instant(dstAfter, "America/New_York", true, "zh"))
    }

    @Test fun compactDatesNeverBridgeMissingDatesOrChangeTheSourceList() {
        val source = listOf("2026-10-05", "2026-10-02", "2026-10-01", "2026-10-02", "2026-10-07", "2026-10-06")
        val unchanged = source.toList()
        assertEquals("2026年10月1日—2日 · 2026年10月5日—7日", PayrollDateDisplay.compactDates(source, "zh"))
        assertEquals(unchanged, source)
        assertEquals("2024年2月28日 — 2024年3月1日", PayrollDateDisplay.compactDates(listOf("2024-03-01", "2024-02-28", "2024-02-29"), "zh"))
        assertEquals("2024年2月28日 · 2024年3月1日", PayrollDateDisplay.compactDates(listOf("2024-03-01", "2024-02-28"), "zh"))
    }

    @Test fun missingOrMalformedValuesStayUnavailableForSemanticUiLabels() {
        listOf(null, "", "2026-02-29", "2026-10-28T00:00:00Z", " 2026-10-28", "2026-10-2").forEach {
            assertNull(PayrollDateDisplay.date(it, "en"))
        }
        assertNull(PayrollDateDisplay.month("2026-13", "en"))
        assertNull(PayrollDateDisplay.month(null, "en"))
        assertNull(PayrollDateDisplay.period(null, "2026-10-31", languageTag = "en"))
        assertNull(PayrollDateDisplay.instant(null, "Asia/Singapore", languageTag = "en"))
        assertNull(PayrollDateDisplay.instant(0, "Asia/Singapore", languageTag = "en"))
        assertNull(PayrollDateDisplay.instant(1793151000000, "not/a-zone", languageTag = "en"))
        assertNull(PayrollDateDisplay.instant(Long.MAX_VALUE, "UTC", languageTag = "en"))
        assertNull(PayrollDateDisplay.compactDates(emptyList(), "en"))
        assertNull(PayrollDateDisplay.compactDates(listOf("2026-10-28", "bad-date"), "en"))
    }
}
