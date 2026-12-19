package com.workpasshub.android

import com.workpasshub.android.ui.inboxTimestamp
import com.workpasshub.android.ui.inboxDate
import com.workpasshub.android.ui.payroll.PayrollDateDisplay
import java.time.Instant
import java.util.TimeZone
import org.junit.Assert.*
import org.junit.Test

class InboxTimestampTest {
    @Test fun leaveDatesUseAppLanguageWithoutTimeZoneConversion() {
        val original = TimeZone.getDefault()
        try {
            for (device in listOf("UTC", "Pacific/Kiritimati", "America/Los_Angeles")) {
                TimeZone.setDefault(TimeZone.getTimeZone(device))
                assertEquals("2026年10月28日", inboxDate("leave", "2026-10-28", "zh"))
                assertEquals(PayrollDateDisplay.date("2026-10-28", "en"), inboxDate("leave", "2026-10-28", "en"))
                assertNotEquals("2026-10-28", inboxDate("leave", "2026-10-28", "en"))
            }
            assertEquals("2026-99-99", inboxDate("leave", "2026-99-99", "zh"))
            assertEquals("2026-10-28", inboxDate("time", "2026-10-28", "zh"))
        } finally { TimeZone.setDefault(original) }
    }
    @Test fun companyZoneControlsDayAndDeviceZoneDoesNot() {
        val instant = Instant.parse("2026-10-28T01:30:00Z").toEpochMilli()
        val original = TimeZone.getDefault()
        try {
            for (device in listOf("UTC", "Pacific/Kiritimati", "America/Los_Angeles")) {
                TimeZone.setDefault(TimeZone.getTimeZone(device))
                assertEquals("2026年10月28日 09:30", inboxTimestamp(instant, "Asia/Singapore", "zh"))
                assertEquals("2026年10月27日 18:30", inboxTimestamp(instant, "America/Los_Angeles", "zh"))
            }
        } finally { TimeZone.setDefault(original) }
    }

    @Test fun daylightSavingAndInvalidZoneNeverGuessAnotherZone() {
        val before = Instant.parse("2026-03-08T06:30:00Z").toEpochMilli()
        val after = Instant.parse("2026-03-08T07:30:00Z").toEpochMilli()
        assertEquals("2026年3月8日 01:30", inboxTimestamp(before, "America/New_York", "zh"))
        assertEquals("2026年3月8日 03:30", inboxTimestamp(after, "America/New_York", "zh"))
        assertNull(inboxTimestamp(before, "invalid-zone", "en"))
        assertNull(inboxTimestamp(before, null, "en"))
        assertNull(inboxTimestamp(0, "UTC", "en"))
        assertNull(inboxTimestamp(Long.MAX_VALUE, "UTC", "en"))
        for (tag in listOf("en", "zh", "bn", "ms", "th", "hi", "my", "ta"))
            assertTrue(requireNotNull(inboxTimestamp(before, "UTC", tag)).contains("2026"))
    }
}
