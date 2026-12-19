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

@RunWith(AndroidJUnit4::class)
class LiveConditionalLeaveWorkflowQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private fun tag(name: String) = compose.onNodeWithTag(name)
    private fun ready() { compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }; assertNull("Operation error", model.state.value.error) }
    private fun login(number: String) {
        ready()
        if (model.tenantLogin.state.value.selected == null) {
            tag("login-company-search").performTextReplacement("JOURNEY2026")
            compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
            assertFalse(model.tenantLogin.state.value.searchFailed)
            tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
        }
        tag("login-employee-number").performTextReplacement(number)
        tag("login-password").performTextReplacement(qa.arg("password")); tag("login-password").performImeAction()
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot != null || model.state.value.error != null) }
        ready(); assertEquals(qa.arg("companyId"), model.state.value.boot?.company?.id)
    }
    private fun signOut() {
        compose.runOnIdle { model.signOut() }
        compose.waitUntil(90_000) { compose.onAllNodesWithTag("login-employee-number").fetchSemanticsNodes().isNotEmpty() }
    }
    private fun submit(date: String, route: String, stages: Int, reason: String): String {
        compose.runOnIdle { model.newLeave() }; ready()
        compose.runOnIdle { val draft = model.state.value.leaveDraft!!; model.updateLeave(draft.copy(startOn=date,endOn=date,reason=reason)) }
        tag("leave-preview").performScrollTo().performClick(); ready()
        val preview=model.state.value.leavePreview!!
        assertTrue(preview.canSubmit); assertEquals(route,preview.workflowMatch?.routeName); assertEquals(stages,preview.stages.size)
        tag("leave-workflow-route").performScrollTo().assertTextContains(route)
        tag("leave-submit").performScrollTo().assertIsEnabled().performClick()
        compose.waitUntil(90_000) { model.entitlementController.state.value?.leave != null || model.entitlementController.state.value?.error != null }
        val entitlement=model.entitlementController.state.value!!;assertNull(entitlement.error)
        val request=entitlement.leave!!;assertEquals("pending",request.status);assertEquals(1,request.currentStep);assertEquals(stages,request.stepCount)
        return request.id
    }
    private fun review(id: String, expectedStep: Int, stages: Int, reason: String) {
        compose.runOnIdle { model.openLeaves("review") };ready()
        compose.waitUntil(90_000) { model.state.value.leavePage.items.any { it.id == id } }
        val row=model.state.value.leavePage.items.single { it.id == id }
        assertEquals("pending",row.status);assertTrue(row.canReview);assertEquals(expectedStep,row.currentStep);assertEquals(stages,row.stepCount)
        tag("leave-approve-$id").performScrollTo().performClick()
        qa.node(R.string.leave_review_reason).performTextReplacement(reason);qa.node(R.string.confirm).performClick();ready()
    }
    @Test fun twoEmployeesFollowDifferentPublishedRoutes() {
        login("WK-1001")
        val named=submit(qa.args.getString("namedDate") ?: "2026-12-22","Named employee route",2,"Synthetic named route")
        signOut();login("SUP-1001");review(named,1,2,"Synthetic supervisor review")
        compose.waitUntil(90_000) { model.state.value.leavePage.items.any { it.id == named && it.currentStep == 2 } }
        signOut();login("HR-1001");review(named,2,2,"Synthetic final HR review")
        compose.waitUntil(90_000) { model.state.value.leavePage.items.any { it.id == named && it.status == "approved" } }
        signOut();login("ALT-1001")
        val fallback=submit(qa.args.getString("fallbackDate") ?: "2026-12-23","Other employee fallback",1,"Synthetic alternate route")
        signOut();login("HR-1001");review(fallback,1,1,"Synthetic fallback HR review")
        compose.waitUntil(90_000) { model.state.value.leavePage.items.any { it.id == fallback && it.status == "approved" } }
        signOut();login("ALT-1001");compose.runOnIdle { model.openLeaves("mine") };ready()
        compose.waitUntil(90_000) { model.state.value.leavePage.items.any { it.id == fallback && it.status == "approved" } }
        val result=model.state.value.leavePage.items.single { it.id == fallback }
        assertEquals("Other employee fallback", result.workflowMatch?.routeName);assertEquals(1,result.stepCount)
    }
}
