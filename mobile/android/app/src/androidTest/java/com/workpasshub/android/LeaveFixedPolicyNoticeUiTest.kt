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

/** UI-only synthetic preview: no server request, employee data, or submission. */
@RunWith(AndroidJUnit4::class)
class LeaveFixedPolicyNoticeUiTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val languages get() = (compose.activity.application as WorkPassApplication).languages
    private var previous: AppLanguage? = null
    @After fun restore() { previous?.let { lang -> compose.activityRule.scenario.onActivity { languages.select(lang, it) } } }

    private fun render(language: AppLanguage, hasPolicy: Boolean) {
        previous = previous ?: languages.currentState().selected
        compose.activityRule.scenario.onActivity { languages.select(language, it) }
        compose.waitUntil(20_000) { languages.currentState().effective == language }
        val definition = LeavePolicyDefinition("QA", "Synthetic policy", "annual", 480, "09:00", entitlementMode = "manual", allowedUnits = listOf("day"))
        val policy = LeavePolicy("qa-policy", "qa-policy", 1, 1, "published", true, definition)
        val draft = LeaveDraft(policyId = "qa-policy", reason = "Synthetic preview")
        val preview = LeavePreview(managed = true, canSubmit = true, policyId = if (hasPolicy) "qa-policy" else null, durationMinutes = 480)
        val state = WorkPassState(leaveConfiguration = LeaveConfiguration(managed = true, policies = listOf(policy)), leaveDraft = draft, leavePreview = preview, leavePreviewFor = draft)
        compose.activityRule.scenario.onActivity { activity ->
            val model = ViewModelProvider(activity)[WorkPassViewModel::class.java]
            activity.setContent { WorkPassTheme { LeaveEditor(state, model) } }
        }
        compose.waitForIdle()
    }
    @Test fun englishPolicyPreviewShowsNotice() {
        render(AppLanguage.ENGLISH, true)
        compose.onNodeWithTag("leave-fixed-policy-time-notice").performScrollTo().assertIsDisplayed().assertTextContains("shifts, overnight", substring = true)
    }
    @Test fun chinesePolicyPreviewShowsNotice() {
        render(AppLanguage.CHINESE, true)
        compose.onNodeWithTag("leave-fixed-policy-time-notice").performScrollTo().assertIsDisplayed().assertTextContains("实际班次", substring = true)
    }
    @Test fun noPolicyPreviewDoesNotShowNotice() {
        render(AppLanguage.ENGLISH, false)
        compose.onNodeWithTag("leave-fixed-policy-time-notice").assertDoesNotExist()
    }
}
