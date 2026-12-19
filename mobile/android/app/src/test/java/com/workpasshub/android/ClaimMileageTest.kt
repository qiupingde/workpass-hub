package com.workpasshub.android

import com.workpasshub.android.ui.claimMeters
import org.junit.Assert.*
import org.junit.Test

class ClaimMileageTest {
 @Test fun convertsKilometresExactlyAndRejectsOutOfRangeOrAmbiguousInput() {
  assertEquals(12500L, claimMeters("12.5")); assertEquals(1L, claimMeters("0.001")); assertEquals(10000000L, claimMeters("10000")); assertEquals(12345L, claimMeters("12,345"))
  for (value in listOf("0", "0.0001", "10000.001", "-1", "1e3", "12,345.6", "")) assertNull(value,claimMeters(value))
 }
}
