package com.workpasshub.android.data

import kotlinx.serialization.json.*

/** Fixed-only client guard before decoding can coerce malformed/new fields. */
internal fun requireFixedLeaveObject(value: JsonElement) {
    val obj=value as? JsonObject ?: throw IllegalArgumentException("invalid_response")
    obj["calculationMode"]?.let { mode ->
        require(mode is JsonPrimitive && mode.isString && mode.content == "fixed") { "leave_format_unsupported" }
    }
    obj["segments"]?.let { raw ->
        val segments=raw as? JsonArray ?: throw IllegalArgumentException("invalid_response")
        segments.forEach { segment ->
            val row=segment as? JsonObject ?: throw IllegalArgumentException("invalid_response")
            require(row["businessDate"] == null || row["businessDate"] is JsonNull) { "leave_format_unsupported" }
        }
    }
}
internal fun requireFixedLeavePage(value: JsonElement) {
    val obj=value as? JsonObject ?: throw IllegalArgumentException("invalid_response")
    val items=obj["items"] as? JsonArray ?: throw IllegalArgumentException("invalid_response")
    items.forEach(::requireFixedLeaveObject)
}
