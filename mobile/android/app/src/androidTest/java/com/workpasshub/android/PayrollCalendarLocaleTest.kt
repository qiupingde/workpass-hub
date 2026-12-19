package com.workpasshub.android

import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.ui.payroll.PayrollDateDisplay
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.time.Instant
import java.util.TimeZone

/** Runs against Android's actual locale/calendar data, including the API26 implementation. */
@RunWith(AndroidJUnit4::class)
class PayrollCalendarLocaleTest {
    @Test fun eightLocalesKeepGregorianYearsAndLocalizedMonthNames() {
        for (tag in listOf("en", "zh", "bn", "ms", "th", "hi", "my", "ta")) {
            val date = requireNotNull(PayrollDateDisplay.date("2026-10-28", tag))
            val month = requireNotNull(PayrollDateDisplay.month("2026-10", tag))
            assertTrue("Gregorian date for $tag: $date", date.contains("2026"))
            assertTrue("Gregorian month for $tag: $month", month.contains("2026"))
            assertFalse(date.contains("2569"))
            if (tag != "en") assertNotEquals("Localized month for $tag", "October 2026", month)
        }
        assertEquals(PayrollDateDisplay.date("2026-10-28", "th-TH"),
            PayrollDateDisplay.date("2026-10-28", "th-TH-u-ca-buddhist"))
    }

    @Test fun dateOnlyAndCompanyTimestampStaySeparateAcrossDeviceTimeZones() {
        val previous = TimeZone.getDefault()
        val instant = Instant.parse("2026-10-28T01:30:00Z").toEpochMilli()
        try {
            for (zone in listOf("Pacific/Kiritimati", "America/Los_Angeles", "UTC")) {
                TimeZone.setDefault(TimeZone.getTimeZone(zone))
                assertEquals("2024年2月29日", PayrollDateDisplay.date("2024-02-29", "zh"))
                assertEquals("2026年10月28日 09:30", PayrollDateDisplay.instant(instant, "Asia/Singapore", languageTag = "zh"))
                assertEquals("2026年10月27日 18:30", PayrollDateDisplay.instant(instant, "America/Los_Angeles", languageTag = "zh"))
            }
        } finally { TimeZone.setDefault(previous) }
    }

    @Test fun leapMonthAndCrossYearKeepExactBoundaries() {
        assertEquals("2024年2月", PayrollDateDisplay.period("2024-02-01", "2024-02-29", languageTag = "zh"))
        assertEquals("2026年12月31日 — 2027年1月1日",
            PayrollDateDisplay.period("2026-12-31", "2027-01-01", languageTag = "zh"))
        assertNull(PayrollDateDisplay.date("2026-02-29", "zh"))
        assertNull(PayrollDateDisplay.date(null, "zh"))
    }
}
