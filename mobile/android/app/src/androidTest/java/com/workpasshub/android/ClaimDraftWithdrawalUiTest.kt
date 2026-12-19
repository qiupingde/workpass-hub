package com.workpasshub.android

import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Text
import androidx.compose.material3.Button
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.ui.ClaimDraftWithdrawalControls
import com.workpasshub.android.ui.WorkPassTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Component interaction with synthetic state; no service request. */
@RunWith(AndroidJUnit4::class)
class ClaimDraftWithdrawalUiTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    @Test fun reasonAndConfirmationAreRequired() {
        compose.activityRule.scenario.onActivity { activity -> activity.setContent {
            WorkPassTheme {
                var result by remember { mutableStateOf("none") }
                var reason by remember { mutableStateOf("") }
                var visible by remember { mutableStateOf(true) }
                Column {
                    if (visible) ClaimDraftWithdrawalControls("synthetic", false, false, false, 0, false, reason, { reason = it }) { result = it }
                    Button(onClick = { visible = !visible }, modifier = Modifier.testTag("toggle-withdraw-controls")) { Text("Toggle") }
                    Text(result, Modifier.testTag("withdraw-result"))
                }
            }
        } }
        compose.onNodeWithTag("claim-withdraw-draft").assertIsNotEnabled()
        compose.onNodeWithTag("claim-withdraw-draft-reason").performTextInput("  Account changed  ")
        compose.onNodeWithTag("toggle-withdraw-controls").performClick()
        compose.onNodeWithTag("toggle-withdraw-controls").performClick()
        compose.onNodeWithTag("claim-withdraw-draft-reason").assertTextContains("Account changed", substring = true)
        compose.onNodeWithTag("claim-withdraw-draft").assertIsEnabled().performClick()
        compose.onNodeWithTag("withdraw-result").assertTextEquals("none")
        compose.onNodeWithTag("claim-confirm-withdraw-draft").performClick()
        compose.onNodeWithTag("withdraw-result").assertTextEquals("Account changed")
    }
}
