package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.ui.Destination
import com.workpasshub.android.ui.WorkPassViewModel
import okhttp3.OkHttpClient
import okhttp3.Request
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.TimeUnit

/** Synthetic tenant, real local service; proxy injects eligibility 409 only. */
@RunWith(AndroidJUnit4::class)
class LiveClaimEligibilityConflictQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private fun tag(value: String) = compose.onNodeWithTag(value)
    private fun text(id: Int) = compose.activity.getString(id)
    private fun control(mode: String) {
        OkHttpClient.Builder().callTimeout(30, TimeUnit.SECONDS).build().newCall(Request.Builder().url("http://127.0.0.1:3415/__qa?mode=$mode").build()).execute().use { assertEquals(200, it.code) }
    }
    @Test fun conflictHidesOldAllowanceAndRetryLoadsCurrentMonth() {
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
        if (model.tenantLogin.state.value.selected != null) tag("login-change-company").performScrollTo().performClick()
        tag("login-company-search").performTextReplacement("JOURNEY2026")
        compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
        assertFalse(model.tenantLogin.state.value.searchFailed)
        tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
        tag("login-employee-number").performTextReplacement(qa.arg("workerNumber"))
        tag("login-password").performTextReplacement(qa.arg("password")); tag("login-password").performImeAction()
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot != null || model.state.value.error != null) }
        assertNull(model.state.value.error)
        compose.runOnIdle { model.navigate(Destination.CLAIMS) }
        compose.waitUntil(90_000) { runCatching { tag("claims-screen").performScrollToNode(hasTestTag("claim-category-travel")); true }.getOrDefault(false) }
        tag("claim-category-travel").performClick()
        tag("claims-screen").performScrollToNode(hasTestTag("claim-eligibility-date")); tag("claim-eligibility-date").performTextReplacement("2026-10-29")
        compose.waitUntil(90_000) { runCatching { tag("claims-screen").performScrollToNode(hasTestTag("claim-eligibility-bucket-0")); tag("claim-eligibility-bucket-0").assert(hasAnyDescendant(hasText("2026-10", substring = true))); true }.getOrDefault(false) }
        fun field(id: Int, value: String) { compose.onNode(hasText(text(id)) and hasSetTextAction()).performScrollTo().performTextReplacement(value) }
        field(R.string.claim_copy_10, "Synthetic merchant")
        field(R.string.claim_copy_11, "CONFLICT-TEST")
        tag("claim-new-amount").performScrollTo().performTextReplacement("1.11")
        field(R.string.claim_copy_13, "Synthetic eligibility retry")
        tag("claims-screen").performScrollToNode(hasText(text(R.string.claim_copy_44)))
        compose.onNode(isToggleable() and hasAnySibling(hasText(text(R.string.claim_copy_44)))).performClick()
        tag("claim-create").performScrollTo().assertIsEnabled()
        control("conflict")
        tag("claims-screen").performScrollToNode(hasTestTag("claim-eligibility-date")); tag("claim-eligibility-date").performTextReplacement("2026-11-01")
        compose.waitUntil(90_000) { compose.onAllNodesWithText(text(R.string.claim_eligibility_3)).fetchSemanticsNodes().isNotEmpty() }
        compose.onAllNodesWithTag("claim-eligibility-bucket-0").assertCountEquals(0)
        // Changing the expense date clears confirmation; restore it so the
        // disabled button cannot be attributed to an incomplete form.
        tag("claims-screen").performScrollToNode(hasText(text(R.string.claim_copy_44)))
        compose.onNode(isToggleable() and hasAnySibling(hasText(text(R.string.claim_copy_44)))).assertIsOff().performClick().assertIsOn()
        tag("claim-create").performScrollTo().assertIsNotEnabled()
        androidx.test.espresso.Espresso.closeSoftKeyboard()
        tag("claims-screen").performScrollToNode(hasText(text(R.string.claim_eligibility_3)))
        qa.screenshot("claim-eligibility-conflict-error")
        control("normal")
        tag("claims-screen").performScrollToNode(hasText(text(R.string.claim_eligibility_4)))
        compose.onNodeWithText(text(R.string.claim_eligibility_4)).performClick()
        compose.waitUntil(90_000) { runCatching { tag("claims-screen").performScrollToNode(hasTestTag("claim-eligibility-bucket-0")); tag("claim-eligibility-bucket-0").assert(hasAnyDescendant(hasText("2026-11", substring = true))); true }.getOrDefault(false) }
        tag("claim-create").performScrollTo().assertIsEnabled()
        qa.screenshot("claim-eligibility-conflict-recovered")
    }
}
