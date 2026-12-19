package com.workpasshub.android.data

import kotlinx.serialization.Serializable
import java.time.LocalDate

@Serializable data class LeaveMedicalMetadata(val certificateDate: String? = null, val certificateDays: Int? = null, val clinic: String? = null) {
    val isEmpty: Boolean get() = certificateDate == null && certificateDays == null && clinic == null
    companion object {
        fun fromInputs(date: String, days: String, clinic: String): LeaveMedicalMetadata {
            val d = date.trim().takeIf { it.isNotEmpty() }
            require(d == null || runCatching { LocalDate.parse(d).toString() == d }.getOrDefault(false)) { "invalid_medical_metadata" }
            val n = days.trim().takeIf { it.isNotEmpty() }
            require(n == null || (n.matches(Regex("^[1-9][0-9]{0,2}$")) && n.toInt() in 1..365)) { "invalid_medical_metadata" }
            val c = clinic.trim().takeIf { it.isNotEmpty() }
            require(c == null || c.length <= 180) { "invalid_medical_metadata" }
            return LeaveMedicalMetadata(d, n?.toInt(), c)
        }
    }
}
@Serializable data class LeaveAttachment(val id: String, val requestId: String, val filename: String, val mime: String, val size: Long, val createdAt: Long, val medical: LeaveMedicalMetadata? = null)
