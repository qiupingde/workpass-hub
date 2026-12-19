package com.workpasshub.android

import androidx.activity.compose.setContent
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.i18n.AppLanguage
import com.workpasshub.android.ui.ClaimFxDetails
import com.workpasshub.android.ui.claimAmount
import com.workpasshub.android.ui.WorkPassTheme
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.After
import org.junit.Rule
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Synthetic receipt only; does not exercise network, approval, or actual exchange rates. */
@RunWith(AndroidJUnit4::class)
class ClaimFxReviewUiTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val languages get() = (compose.activity.application as WorkPassApplication).languages
    private var previous: AppLanguage? = null
    @After fun restore() { previous?.let { lang -> compose.activityRule.scenario.onActivity { languages.select(lang, it) } } }

    @Test fun chineseReviewShowsBasisRatioAndAmount() {
        previous = languages.currentState().selected
        compose.activityRule.scenario.onActivity { languages.select(AppLanguage.CHINESE, it) }
        compose.waitUntil(20_000) { languages.currentState().effective == AppLanguage.CHINESE }
        val receipt = Json.parseToJsonElement("""{"originalCurrency":"JPY","originalCents":1500,"fx":{"numerator":9,"denominator":10,"confirmed":true,"reference":"合成汇率"}}""").jsonObject
        compose.activityRule.scenario.onActivity { activity ->
            activity.setContent { WorkPassTheme { ClaimFxDetails(receipt, "SGD", ::claimAmount) } }
        }
        compose.onNodeWithText("汇率依据：合成汇率").assertIsDisplayed()
        assertTrue(claimAmount(9, "SGD").contains("0.09"))
        compose.onNodeWithText("等值金额：${claimAmount(10, "JPY")} → ${claimAmount(9, "SGD")}").assertIsDisplayed()
        assertTrue(claimAmount(1350, "SGD").contains("13.50"))
        compose.onNodeWithText("折算金额：${claimAmount(1350, "SGD")}").assertIsDisplayed()
        compose.onNodeWithText("Not confirmed").assertDoesNotExist()
    }
}
