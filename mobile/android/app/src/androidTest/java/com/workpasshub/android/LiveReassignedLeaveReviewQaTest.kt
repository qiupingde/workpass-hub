package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.ui.WorkPassViewModel
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Only for a disposable synthetic tenant with the test-only server gate. */
@RunWith(AndroidJUnit4::class)
class LiveReassignedLeaveReviewQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private fun tag(value: String) = compose.onNodeWithTag(value)

    @Test fun replacementReviewsReassignedRequest() {
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
        if (model.tenantLogin.state.value.selected != null) tag("login-change-company").performScrollTo().performClick()
        tag("login-company-search").performTextReplacement(qa.arg("companyCode"))
        compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
        assertFalse(model.tenantLogin.state.value.searchFailed)
        tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
        tag("login-employee-number").performTextReplacement(qa.arg("employeeNumber"))
        tag("login-password").performTextReplacement(qa.arg("password")); tag("login-password").performImeAction()
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot != null || model.state.value.error != null) }
        assertNull(model.state.value.error)
        compose.runOnIdle { model.openLeaves("review") }
        val id = qa.arg("requestId")
        compose.waitUntil(90_000) { model.reassignedLeaveController.state.value?.page?.items?.any { it.id == id } == true }
        tag("leave-request-list").performScrollToNode(hasTestTag("reassigned-approve-$id"))
        tag("reassigned-approve-$id").assertIsDisplayed().performClick()
        qa.node(R.string.leave_review_reason).performTextReplacement("Synthetic Android approval")
        qa.node(R.string.confirm).performClick()
        compose.waitUntil(90_000) {
            val state = model.reassignedLeaveController.state.value
            state != null && !state.busy && state.problem == null && state.page != null && state.page.items.none { it.id == id }
        }
    }
}
