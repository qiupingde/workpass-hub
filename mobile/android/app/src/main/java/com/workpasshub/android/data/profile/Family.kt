package com.workpasshub.android.data.profile

import kotlinx.serialization.Serializable

@Serializable data class FamilyItem(val id: String, val personId: String, val version: Int, val name: String, val relation: String, val birthDate: String? = null, val createdAt: Long)
@Serializable data class FamilyPage(val companyId: String, val personId: String, val enabled: Boolean, val items: List<FamilyItem> = emptyList(), val nextCursor: ContactCursor? = null)
