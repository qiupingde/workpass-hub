package com.workpasshub.android

import com.workpasshub.android.data.TimeDraft
import com.workpasshub.android.ui.TimeValidation
import org.junit.Assert.*
import org.junit.Test

class TimeValidationTest {
    private val valid = TimeDraft(personId = "worker-1", siteId = "site-1", date = "2026-10-26")
    @Test fun validIntervalHasMatchingNetMinutes() { assertNull(TimeValidation.validate(valid)) }
    @Test fun doesNotInventHoursFromAMismatchingInterval() { assertEquals("minutes_mismatch", TimeValidation.validate(valid.copy(normalMinutes = "540"))) }
    @Test fun splitOvernightWorkIsRequired() { assertEquals("invalid_interval", TimeValidation.validate(valid.copy(startTime = "22:00", endTime = "06:00"))) }
    @Test fun endOfDayIsSupported() { assertNull(TimeValidation.validate(valid.copy(startTime = "22:00", endTime = "24:00", breakMinutes = "0", normalMinutes = "120"))) }
    @Test fun dailyTotalNeedsNoBreak() {
        assertNull(TimeValidation.validate(valid.copy(startTime = "", endTime = "", breakMinutes = "0")))
        assertEquals("break_requires_time", TimeValidation.validate(valid.copy(startTime = "", endTime = "")))
    }
    @Test fun workerAndSiteAreRequired() { assertEquals("select_person_site", TimeValidation.validate(valid.copy(personId = ""))) }
    @Test fun malformedAndNegativeMinutesAreRejected() {
        assertEquals("invalid_minutes", TimeValidation.validate(valid.copy(normalMinutes = "-1")))
        assertEquals("invalid_minutes", TimeValidation.validate(valid.copy(otMinutes = "1.5")))
    }
    @Test fun nonexistentCalendarDateIsRejected() { assertEquals("invalid_date", TimeValidation.validate(valid.copy(date = "2026-02-30"))) }
}
