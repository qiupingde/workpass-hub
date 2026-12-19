package com.workpasshub.android

import com.workpasshub.android.ui.leaveDate
import com.workpasshub.android.ui.leaveDateRange
import org.junit.Assert.*
import org.junit.Test
import java.util.TimeZone

class LeaveDateDisplayTest {
    @Test fun rangesAreUnambiguousAndDoNotShiftWithDeviceTimeZone() {
        assertEquals("2027年1月4日", leaveDateRange("2027-01-04", "2027-01-04", "zh"))
        assertEquals("2027年1月4日—6日", leaveDateRange("2027-01-04", "2027-01-06", "zh"))
        assertTrue(leaveDateRange("2026-12-31", "2027-01-01", "zh").contains("2026"))
        assertTrue(leaveDateRange("2026-12-31", "2027-01-01", "zh").contains("2027"))
        assertEquals("bad → 2027年1月4日", leaveDateRange("bad", "2027-01-04", "zh"))
        assertEquals("2027年1月4日 → 2027年1月3日", leaveDateRange("2027-01-04", "2027-01-03", "zh"))
        for (language in listOf("en", "zh", "bn", "ms", "th", "hi", "my", "ta")) {
            val single = leaveDate("2027-01-04", language)
            assertEquals(single, leaveDateRange("2027-01-04", "2027-01-04", language))
            assertTrue(single.contains("2027"))
        }
        val previous = TimeZone.getDefault()
        try {
            val results = listOf("Pacific/Kiritimati", "America/Los_Angeles").map {
                TimeZone.setDefault(TimeZone.getTimeZone(it)); leaveDateRange("2027-01-04", "2027-01-06", "zh")
            }
            assertEquals(results.first(), results.last())
        } finally { TimeZone.setDefault(previous) }
    }
}
