package com.workpasshub.android.data

import kotlinx.serialization.Serializable

@Serializable data class ReassignmentOwnerEntry(
    val step: Int, val fromName: String, val toName: String,
    val actorName: String?, val reason: String, val createdAt: Long,
)

@Serializable data class ReassignmentOwnerHistory(val items: List<ReassignmentOwnerEntry>) {
    fun validate() {
        require(items.size <= 500 && items.all {
            it.step in 1..5 && it.fromName.length <= 200 && it.toName.length <= 200 &&
                (it.actorName == null || it.actorName.length <= 200) && it.reason.length in 1..1000 &&
                it.createdAt in 1..8_640_000_000_000_000L
        }) { "invalid_response" }
    }
}
