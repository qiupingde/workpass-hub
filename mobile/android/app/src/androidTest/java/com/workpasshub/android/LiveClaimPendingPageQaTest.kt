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

/** Synthetic data and a locally running real service. */
@RunWith(AndroidJUnit4::class)
class LiveClaimPendingPageQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model get() = compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] }
    private fun tag(value: String) = compose.onNodeWithTag(value)
    private fun find(value: String) = compose.waitUntil(90000) {
        runCatching { tag("claims-screen").performScrollToNode(hasTestTag(value)); true }.getOrDefault(false)
    }
    @Test fun supervisorCanPageAndReturnToFirstPage() {
        val active = model
        compose.waitUntil(90000) { !active.state.value.loading && !active.state.value.busy }
        if (active.tenantLogin.state.value.selected != null) tag("login-change-company").performScrollTo().performClick()
        tag("login-company-search").performTextReplacement("JOURNEY2026")
        compose.waitUntil(90000) { active.tenantLogin.state.value.searched || active.tenantLogin.state.value.searchFailed }
        assertFalse(active.tenantLogin.state.value.searchFailed)
        tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
        tag("login-employee-number").performTextReplacement(qa.arg("supervisorNumber"))
        tag("login-password").performTextReplacement(qa.arg("password")); tag("login-password").performImeAction()
        compose.waitUntil(90000) { !active.state.value.loading && !active.state.value.busy && active.state.value.boot != null }
        compose.runOnIdle { active.navigate(Destination.CLAIMS) }
        compose.waitUntil(90000) { compose.onAllNodesWithText(compose.activity.getString(R.string.claim_copy_6)).fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithText(compose.activity.getString(R.string.claim_copy_6)).performClick()
        find("claim-open-qa-claim-page-40")
        find("claim-page-next"); tag("claim-page-next").performClick()
        find("claim-open-qa-claim-page-20")
        find("claim-page-next"); tag("claim-page-next").performClick()
        find("claim-open-qa-claim-page-00")
        find("claim-page-first"); tag("claim-page-first").performClick()
        find("claim-open-qa-claim-page-40")
    }
}
