package com.workpasshub.android

import androidx.activity.compose.setContent
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.data.*
import com.workpasshub.android.i18n.AppLanguage
import com.workpasshub.android.ui.*
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Synthetic preview: no network, approval, or submission. */
@RunWith(AndroidJUnit4::class)
class LeaveEligibilityBlockerUiTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val languages get() = (compose.activity.application as WorkPassApplication).languages
    private var previous: AppLanguage? = null
    @After fun restore() { previous?.let { lang -> compose.activityRule.scenario.onActivity { languages.select(lang, it) } } }

    @Test fun chinesePreviewDisplaysKnownReasonsAndDisablesSubmit() {
        previous = languages.currentState().selected
        compose.activityRule.scenario.onActivity { languages.select(AppLanguage.CHINESE, it) }
        compose.waitUntil(20_000) { languages.currentState().effective == AppLanguage.CHINESE }
        val policy = LeavePolicy("qa", "qa", 1, 1, "published", true,
            LeavePolicyDefinition("QA", "Synthetic policy", "annual", 480, "09:00", entitlementMode = "manual", allowedUnits = listOf("day")))
        val draft = LeaveDraft(policyId = "qa", reason = "Synthetic")
        val preview = LeavePreview(managed = true, canSubmit = false, policyId = "qa", durationMinutes = 0, blockers = listOf(
            "This leave policy does not apply to you.",
            "Confirmed employment must cover the requested leave dates.",
            "A changed server message.",
            "Unknown server message.",
            "Localized balance message from server",
            "Localized workflow message from server"
        ), eligibilityBlockers = listOf(LeaveEligibilityBlocker(2, "waiting_period")),
            blockerCodes = listOf(LeaveEligibilityBlocker(4, "insufficient_balance"), LeaveEligibilityBlocker(5, "workflow_not_published")))
        val state = WorkPassState(leaveConfiguration = LeaveConfiguration(managed = true, policies = listOf(policy)), leaveDraft = draft, leavePreview = preview, leavePreviewFor = draft)
        compose.activityRule.scenario.onActivity { activity ->
            val model = ViewModelProvider(activity)[WorkPassViewModel::class.java]
            activity.setContent { WorkPassTheme { LeaveEditor(state, model) } }
        }
        for (text in listOf("此请假政策不适用于您。", "已确认的雇佣期必须覆盖所申请的请假日期。", "申请日期尚未满足该政策的等待期。", "Unknown server message.", "请假余额不足。", "请联系人力资源发布审批流程后再提交申请。"))
            compose.onNodeWithText(text).performScrollTo().assertIsDisplayed()
        compose.onNodeWithText("This leave policy does not apply to you.").assertDoesNotExist()
        compose.onNodeWithTag("leave-submit").performScrollTo().assertIsNotEnabled()
    }
}
