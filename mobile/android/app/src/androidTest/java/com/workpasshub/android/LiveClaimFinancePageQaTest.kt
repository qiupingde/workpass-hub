package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.ui.Destination
import com.workpasshub.android.ui.WorkPassViewModel
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Synthetic finance role with a local service; no payments are made. */
@RunWith(AndroidJUnit4::class)
class LiveClaimFinancePageQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model get() = compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] }
    private fun tag(value: String) = compose.onNodeWithTag(value)
    private fun find(value: String) = compose.waitUntil(90000) {
        runCatching { tag("claims-screen").performScrollToNode(hasTestTag(value)); true }.getOrDefault(false)
    }
    @Test fun financeCanReadHistoryButNotApproveOrPay() {
        val active = model
        compose.waitUntil(90000) { !active.state.value.loading && !active.state.value.busy }
        if (active.tenantLogin.state.value.selected != null) tag("login-change-company").performScrollTo().performClick()
        tag("login-company-search").performTextReplacement("JOURNEY2026")
        compose.waitUntil(90000) { active.tenantLogin.state.value.searched || active.tenantLogin.state.value.searchFailed }
        assertFalse(active.tenantLogin.state.value.searchFailed)
        tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
        tag("login-employee-number").performTextReplacement(qa.arg("financeNumber"))
        tag("login-password").performTextReplacement(qa.arg("password")); tag("login-password").performImeAction()
        compose.waitUntil(90000) { !active.state.value.loading && !active.state.value.busy && active.state.value.boot != null }
        compose.runOnIdle { active.navigate(Destination.CLAIMS) }
        find("claim-finance-tab"); tag("claim-finance-tab").performClick()
        find("claim-open-qa-finance-page-40"); tag("claim-open-qa-finance-page-40").performClick()
        val prefix = compose.activity.getString(R.string.claim_finance_paid, "").trim()
        compose.waitUntil(90000) { runCatching { tag("claims-screen").performScrollToNode(hasText(prefix, substring = true)); true }.getOrDefault(false) }
        compose.onNodeWithText(compose.activity.getString(R.string.claim_copy_19)).assertDoesNotExist()
        find("claim-page-next"); tag("claim-page-next").performClick()
        find("claim-open-qa-finance-page-20")
        find("claim-page-next"); tag("claim-page-next").performClick()
        find("claim-open-qa-finance-page-00")
        find("claim-page-first"); tag("claim-page-first").performClick()
        find("claim-open-qa-finance-page-40")
    }
}
