package com.workpasshub.android

import com.workpasshub.android.ui.entitlement.revocationDateRange
import org.junit.Assert.*
import org.junit.Test
import java.util.TimeZone

class RevocationDateDisplayTest {
    @Test fun localizedRangePreservesCalendarDatesAndFallsBackForInvalidValues() {
        assertEquals("2026年12月7日", revocationDateRange("2026-12-07", "2026-12-07", "zh"))
        assertEquals("2026年12月7日—9日", revocationDateRange("2026-12-07", "2026-12-09", "zh"))
        assertTrue(revocationDateRange("2026-12-07", "2026-12-07", "en").contains("2026"))
        assertEquals("bad → 2026年12月9日", revocationDateRange("bad", "2026-12-09", "zh"))
        val previous = TimeZone.getDefault()
        try {
            val displays = listOf("Pacific/Kiritimati", "America/Los_Angeles").map {
                TimeZone.setDefault(TimeZone.getTimeZone(it)); revocationDateRange("2026-12-07", "2026-12-09", "zh")
            }
            assertEquals(displays.first(), displays.last())
        } finally { TimeZone.setDefault(previous) }
    }
}
