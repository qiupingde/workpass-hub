package com.workpasshub.android.ui

import com.workpasshub.android.data.*
import com.workpasshub.android.BuildConfig
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import okhttp3.CookieJar

data class TenantLoginState(
    val query: String = "", val companies: List<LoginCompany> = emptyList(),
    val selected: LoginCompany? = null, val searching: Boolean = false,
    val searched: Boolean = false, val searchFailed: Boolean = false,
    val passwordChangeRequired: Boolean = false,
)

class TenantLoginController(private val scope: CoroutineScope, context: android.content.Context) {
    private val preferences = context.applicationContext.getSharedPreferences("workpass_company_hint", android.content.Context.MODE_PRIVATE)
    private val remembered = preferences.getString("id", null)?.let { id ->
        preferences.getString("name", null)?.let { name -> LoginCompany(id, name, preferences.getString("code", "") ?: "") }
    }
    private val mutable = MutableStateFlow(TenantLoginState(selected = remembered))
    val state = mutable.asStateFlow()
    private var job: Job? = null
    private var generation = 0
    fun search(query: String) {
        job?.cancel()
        val request = ++generation
        val normalized = query.trim().take(80)
        mutable.update { it.copy(query = query.take(80), companies = emptyList(), searched = false, searchFailed = false, searching = normalized.length >= 2) }
        if (normalized.length < 2) return
        job = scope.launch {
            delay(450)
            try {
                val address = BuildConfig.DEFAULT_SERVER_URL
                if (address.isBlank()) throw IllegalStateException("platform_unavailable")
                // Company discovery must never attach an existing employee's cookie.
                val result = WorkPassApi(address, CookieJar.NO_COOKIES).searchLoginCompanies(normalized)
                if (request == generation) mutable.update { it.copy(companies = result.items, searching = false, searched = true) }
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) { if (request == generation) mutable.update { it.copy(searching = false, searchFailed = true) } }
        }
    }
    fun select(company: LoginCompany?) { job?.cancel(); generation++; mutable.update { TenantLoginState(selected = company) } }
    /** A remembered company is a convenience hint, never evidence of membership. */
    fun rememberAuthenticatedCompany(company: LoginCompany) {
        preferences.edit().putString("id", company.id).putString("name", company.name).putString("code", company.code).apply()
        select(company)
    }
    fun requirePasswordChange() { mutable.update { it.copy(passwordChangeRequired = true) } }
    fun clearPasswordChange() { mutable.update { it.copy(passwordChangeRequired = false) } }
}
