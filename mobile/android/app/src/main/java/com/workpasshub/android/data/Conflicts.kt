package com.workpasshub.android.data

import kotlinx.serialization.Serializable

@Serializable data class ConflictInterval(val date: String, val startMinute: Int? = null, val endMinute: Int? = null)
@Serializable data class ConflictRecord(
    val recordType: String, val id: String, val personId: String, val personName: String = "",
    val status: String, val version: Int, val startOn: String, val endOn: String,
    val intervals: List<ConflictInterval> = emptyList(), val canOpenRecord: Boolean = false,
    val detailScope: String? = null,
) {
    // A summary never grants access by itself; unknown target types/scopes remain closed.
    val mayOpen: Boolean get() = canOpenRecord && (recordType == "timesheet" || (recordType == "leave" && detailScope in listOf("mine", "review")))
}
@Serializable data class ConflictPage(
    val source: ConflictRecord, val items: List<ConflictRecord> = emptyList(), val total: Int = 0,
    val page: Int = 1, val pageSize: Int = 20, val pages: Int = 0, val checkedAt: Long = 0,
)
