package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.ui.WorkPassViewModel
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Disposable synthetic employee, database and test-only server gate. */
@RunWith(AndroidJUnit4::class)
class LiveReassignmentOwnerHistoryQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private fun tag(value: String) = compose.onNodeWithTag(value)
    @Test fun employeeReadsReassignmentHistory() {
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
        compose.runOnIdle { model.openLeaves("mine") }
        val id = qa.arg("requestId")
        compose.waitUntil(90_000) { model.state.value.leavePage.items.any { it.id == id } && model.reassignedLeaveController.state.value?.available == true }
        tag("leave-request-list").performScrollToNode(hasTestTag("leave-workflow-history-$id"))
        tag("leave-workflow-history-$id").performClick()
        compose.waitUntil(90_000) { compose.onAllNodesWithTag("reassignment-owner-history-$id").fetchSemanticsNodes().isNotEmpty() }
        tag("reassignment-owner-history-$id").performScrollTo().performClick()
        val entry = runBlocking { qa.api().reassignmentOwnerHistory(qa.arg("companyId"), id).items.single() }
        compose.waitUntil(90_000) { runCatching {
            tag("leave-request-list").performScrollToNode(hasText(entry.reason, substring = true)); true
        }.getOrDefault(false) }
        compose.onNodeWithText(entry.reason, substring = true).assertIsDisplayed()
        compose.onNodeWithText("${entry.fromName} → ${entry.toName}").assertExists()
        compose.onNodeWithText(requireNotNull(entry.actorName), substring = true).assertExists()
    }
}
