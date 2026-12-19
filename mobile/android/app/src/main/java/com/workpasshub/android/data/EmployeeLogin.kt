package com.workpasshub.android.data

import kotlinx.serialization.Serializable

@Serializable data class LoginCompany(val id: String, val name: String, val code: String = "")
@Serializable data class LoginCompanies(val items: List<LoginCompany> = emptyList())
@Serializable data class EmployeeLoginResult(val companyId: String, val requiresPasswordChange: Boolean = false)

/** An employee number is an identifier, never a substitute for a password. */
fun normalizedEmployeeNumber(value: String): String = value.trim().uppercase(java.util.Locale.ROOT)
