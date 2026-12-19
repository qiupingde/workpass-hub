package com.workpasshub.android

import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.ui.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Synthetic component interaction; does not submit a real claim. */
@RunWith(AndroidJUnit4::class)
class ClaimFxEntryUiTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    @Test fun enteringAndReconfirmingRateProducesExactMinorUnitRatio() {
        compose.activityRule.scenario.onActivity { activity -> activity.setContent {
            WorkPassTheme {
                var entry by remember { mutableStateOf(ClaimFxEntry(currency = "SGD")) }
                var result by remember { mutableStateOf("") }
                Column(Modifier.verticalScroll(rememberScrollState())) {
                    ClaimFxInputs(entry, "SGD", true) { updated, _ -> entry = updated }
                    Button(onClick = { result = claimFxForEntry(entry, "SGD")?.toString() ?: "invalid" }, modifier = Modifier.testTag("fx-test-save")) { Text("Save synthetic") }
                    Text(result, modifier = Modifier.testTag("fx-test-result"))
                }
            }
        } }
        compose.onNodeWithTag("claim-fx-currency").performTextClearance()
        compose.onNodeWithTag("claim-fx-currency").performTextInput("JPY")
        compose.onNodeWithTag("claim-fx-source").performScrollTo().performTextInput("100")
        compose.onNodeWithTag("claim-fx-target").performScrollTo().performTextInput("0.90")
        compose.onNodeWithTag("claim-fx-reference").performScrollTo().performTextInput("Synthetic")
        compose.onNodeWithTag("fx-test-save").performScrollTo().performClick()
        compose.onNodeWithTag("fx-test-result").assertTextContains("invalid")
        compose.onNodeWithTag("claim-fx-confirm").performScrollTo().performClick()
        compose.onNodeWithTag("fx-test-save").performScrollTo().performClick()
        compose.onNodeWithTag("fx-test-result").assertTextContains("\"numerator\":90", substring = true)
        compose.onNodeWithTag("fx-test-result").assertTextContains("\"denominator\":100", substring = true)
        compose.onNodeWithTag("claim-fx-target").performScrollTo().performTextClearance()
        compose.onNodeWithTag("claim-fx-target").performTextInput("1.00")
        compose.onNodeWithTag("fx-test-save").performScrollTo().performClick()
        compose.onNodeWithTag("fx-test-result").assertTextContains("invalid")
    }
}
