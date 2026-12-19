package com.workpasshub.android.data.profile

import kotlinx.serialization.Serializable

@Serializable data class WorkHistoryItem(val id: String, val title: String, val issuer: String, val startOn: String? = null, val endOn: String? = null, val createdAt: Long)
@Serializable data class WorkHistoryPage(val companyId: String, val personId: String, val items: List<WorkHistoryItem> = emptyList(), val nextCursor: ContactCursor? = null)
