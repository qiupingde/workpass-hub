package com.workpasshub.android.data.profile

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject

@Serializable data class ContactProfile(
    val companyId: String, val personId: String,
    val personVersion: Int, val phone: String, val homeCountryAddress: String,
    val singaporeAddress: String, val emergencyContactName: String,
    val emergencyContactRelationship: String, val emergencyContactPhone: String,
) {
    fun fields() = linkedMapOf("phone" to phone, "homeCountryAddress" to homeCountryAddress,
        "singaporeAddress" to singaporeAddress, "emergencyContactName" to emergencyContactName,
        "emergencyContactRelationship" to emergencyContactRelationship, "emergencyContactPhone" to emergencyContactPhone)
}
@Serializable data class ContactChange(
    val id: String, val companyId: String, val personId: String, val applicantId: String,
    val beforeJson: String, val changesJson: String, val reason: String, val status: String,
    val version: Int, val reviewReason: String? = null, val createdAt: Long,
)
@Serializable data class ContactCursor(val createdAt: Long, val id: String)
@Serializable data class ContactChangePage(val items: List<ContactChange>, val nextCursor: ContactCursor? = null)
@Serializable data class PendingContactCommand(val action: String, val data: JsonObject)
