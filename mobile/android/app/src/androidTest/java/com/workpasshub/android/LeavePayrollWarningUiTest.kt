package com.workpasshub.android

import androidx.activity.compose.setContent
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.data.LeavePreview
import com.workpasshub.android.i18n.AppLanguage
import com.workpasshub.android.ui.LeavePreviewCard
import com.workpasshub.android.ui.WorkPassTheme
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Synthetic preview only; it does not submit leave or access payroll records. */
@RunWith(AndroidJUnit4::class)
class LeavePayrollWarningUiTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val languages get() = (compose.activity.application as WorkPassApplication).languages
    private var previous: AppLanguage? = null
    @After fun restore() { previous?.let { lang -> compose.activityRule.scenario.onActivity { languages.select(lang, it) } } }

    private fun render(language: AppLanguage, protected: Boolean) {
        previous = previous ?: languages.currentState().selected
        compose.activityRule.scenario.onActivity { languages.select(language, it) }
        // On API 33+ LocaleManager recreates the Activity asynchronously after the state already
        // reports the new language; wait for the recreated Activity before replacing its content.
        compose.waitUntil(20_000) {
            languages.currentState().effective == language &&
                runCatching { compose.activity.resources.configuration.locales[0].language == language.tag }.getOrDefault(false)
        }
        compose.activityRule.scenario.onActivity { activity ->
            activity.setContent { WorkPassTheme { LeavePreviewCard(LeavePreview(managed = true, canSubmit = true, durationMinutes = 480, payrollProtected = protected), "Asia/Singapore") } }
        }
        compose.waitForIdle()
    }

    @Test fun protectedPreviewDisplaysEnglishWarning() {
        render(AppLanguage.ENGLISH, true)
        compose.onNodeWithText("These dates overlap approved payroll. Contact HR or payroll before final approval.").assertIsDisplayed()
    }

    @Test fun protectedPreviewDisplaysChineseWarning() {
        render(AppLanguage.CHINESE, true)
        compose.onNodeWithText("申请日期涉及已批准工资。最终审批前请联系 HR 或财务处理。").assertIsDisplayed()
    }

    @Test fun unprotectedPreviewDoesNotDisplayWarning() {
        render(AppLanguage.ENGLISH, false)
        compose.onNodeWithText("These dates overlap approved payroll. Contact HR or payroll before final approval.").assertDoesNotExist()
    }
}
