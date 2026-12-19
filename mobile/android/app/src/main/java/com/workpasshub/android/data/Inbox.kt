package com.workpasshub.android.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

@Serializable data class InboxItem(
    val id: String, val kind: String, val severity: String = "normal",
    val sourceType: String = "", val sourceId: String = "", val createdAt: Long,
    val readAt: Long? = null, val acknowledgedAt: Long? = null, val version: Int = 1,
    val data: JsonObject = JsonObject(emptyMap()),
)
@Serializable data class InboxPage(
    val items: List<InboxItem> = emptyList(), val total: Int = 0, val unread: Int = 0,
    val page: Int = 1, val pageSize: Int = 20, val pages: Int = 0,
    val reassignmentReviewerTruncated: Boolean = false, val reassignmentOwnerTruncated: Boolean = false,
)

/** Older clients must not silently interpret an unknown leave notification format. */
fun InboxPage.validateLeaveFormat(rosterV2: Boolean) {
    items.forEach { item ->
        val value = item.data["calculationMode"] ?: return@forEach
        val marker = value as? JsonPrimitive ?: throw IllegalArgumentException("leave_format_unsupported")
        require(marker.isString) { "leave_format_unsupported" }
        when (marker.contentOrNull) {
            "fixed" -> Unit
            "roster" -> require(rosterV2 && item.kind == "leave" && item.sourceType in setOf("leave", "leave_evidence", "leave_revocation")) { "leave_format_unsupported" }
            else -> throw IllegalArgumentException("leave_format_unsupported")
        }
    }
}
