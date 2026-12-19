package com.workpasshub.android.data.profile

import kotlinx.serialization.Serializable

@Serializable data class OwnOrganizationUnit(val name: String, val nameTranslations: Map<String, String> = emptyMap(), val active: Boolean)
@Serializable data class OwnOrganization(val companyId: String, val personId: String, val department: OwnOrganizationUnit? = null, val position: OwnOrganizationUnit? = null, val groups: List<OwnOrganizationUnit> = emptyList())
