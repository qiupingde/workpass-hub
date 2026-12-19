package com.workpasshub.android

import com.workpasshub.android.data.attendance.AttendanceDay
import kotlinx.serialization.json.Json
import org.junit.Assert.*
import org.junit.Test

class AttendanceEmploymentScopeTest {
 @Test fun scopeIsExplicitAndOldServersRemainUnknown() {
  val json=Json { ignoreUnknownKeys=true }
  val old="""{"personId":"p","personName":"Synthetic","businessDate":"2020-06-01","timezone":"Asia/Singapore","status":"unobserved"}"""
  assertNull(json.decodeFromString<AttendanceDay>(old).employmentInScope)
  val outside=old.replace("\"status\":\"unobserved\"", "\"status\":\"unobserved\",\"employmentInScope\":false")
  assertEquals(false,json.decodeFromString<AttendanceDay>(outside).employmentInScope)
 }
}
