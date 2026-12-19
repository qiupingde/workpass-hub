package com.workpasshub.android

import androidx.activity.compose.setContent
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.data.LeaveRequest
import com.workpasshub.android.i18n.AppLanguage
import com.workpasshub.android.ui.LeaveActionDialog
import com.workpasshub.android.ui.WorkPassTheme
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Synthetic UI only: no leave request is sent to a server. */
@RunWith(AndroidJUnit4::class)
class LeaveWithdrawalDialogUiTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val languages get() = (compose.activity.application as WorkPassApplication).languages
    private var previous: AppLanguage? = null
    private var confirmed = 0
    private var dismissed = 0
    @After fun restore() { previous?.let { lang -> compose.activityRule.scenario.onActivity { languages.select(lang, it) } } }

    private fun render(language: AppLanguage, enabled: Boolean = true) {
        previous = previous ?: languages.currentState().selected
        compose.activityRule.scenario.onActivity { languages.select(language, it) }
        // On API 33+ LocaleManager recreates the Activity asynchronously after the state already
        // reports the new language; wait for the recreated Activity before replacing its content.
        compose.waitUntil(20_000) {
            languages.currentState().effective == language &&
                runCatching { compose.activity.resources.configuration.locales[0].language == language.tag }.getOrDefault(false)
        }
        val row = LeaveRequest(id = "synthetic", personId = "person", leaveType = "annual", startOn = "2030-01-07", endOn = "2030-01-07", reason = "synthetic", status = "pending", version = 1, canCancel = true)
        compose.activityRule.scenario.onActivity { activity ->
            activity.setContent { WorkPassTheme { LeaveActionDialog(row, "cancel", enabled, onDismiss = { dismissed++ }, onConfirm = { confirmed++ }) } }
        }
        compose.waitForIdle()
    }
    @Test fun englishDialogExplainsImpactAndCanBeDismissed() {
        render(AppLanguage.ENGLISH)
        compose.onNodeWithText("Withdrawing ends this request. If you apply again, approval starts over and your balance will be checked again.").assertIsDisplayed()
        compose.onNodeWithTag("leave-action-dismiss").performClick()
        compose.runOnIdle { assertEquals(1, dismissed); assertEquals(0, confirmed) }
    }
    @Test fun chineseDialogExplainsImpactAndConfirms() {
        render(AppLanguage.CHINESE)
        compose.onNodeWithText("撤回后，本次申请结束；如重新申请，将重新审批并再次检查假期余额。").assertIsDisplayed()
        compose.onNodeWithTag("leave-action-confirm").performClick()
        compose.runOnIdle { assertEquals(1, confirmed); assertEquals(0, dismissed) }
    }
    @Test fun staleOrBusyDialogCannotConfirm() {
        render(AppLanguage.ENGLISH, enabled = false)
        compose.onNodeWithTag("leave-action-confirm").assertIsNotEnabled()
        compose.runOnIdle { assertEquals(0, confirmed) }
    }
}
