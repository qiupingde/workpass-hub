package com.workpasshub.android

import androidx.compose.foundation.layout.Column
import androidx.activity.compose.setContent
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.ui.ClaimReceiptSummary
import com.workpasshub.android.ui.WorkPassTheme
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class ClaimReceiptSummaryUiTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

    @Test fun receiptDetailsAreSeparatedAndDatesRemainCalendarDates() {
        val receipt = buildJsonObject {
            put("occurredOn", "2024-02-29")
            put("merchant", "Synthetic merchant")
            put("originalCurrency", "SGD")
            put("originalCents", 1250)
        }
        val malformed = buildJsonObject {
            put("occurredOn", "not-a-date")
            put("merchant", "Other synthetic merchant")
            put("originalCurrency", "SGD")
            put("originalCents", 500)
        }
        compose.activityRule.scenario.onActivity { activity ->
            activity.setContent {
                WorkPassTheme {
                    Column {
                        ClaimReceiptSummary(receipt, 1, "SGD", "zh")
                        ClaimReceiptSummary(malformed, 2, "SGD", "en")
                    }
                }
            }
        }
        val first = hasAnyAncestor(hasTestTag("claim-receipt-summary-1"))
        compose.onNode(first and hasText("2024年2月29日", substring = true)).assertIsDisplayed()
        compose.onNode(first and hasText("Synthetic merchant")).assertIsDisplayed()
        compose.onNode(first and hasText("12.50", substring = true)).assertIsDisplayed()
        val second = hasAnyAncestor(hasTestTag("claim-receipt-summary-2"))
        compose.onNode(second and hasText("not-a-date", substring = true)).assertIsDisplayed()
    }
}
