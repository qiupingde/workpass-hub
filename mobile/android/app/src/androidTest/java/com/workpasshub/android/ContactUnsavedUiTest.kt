package com.workpasshub.android

import androidx.activity.compose.setContent
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.espresso.Espresso
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.data.profile.ContactProfile
import com.workpasshub.android.ui.WorkPassTheme
import com.workpasshub.android.ui.profile.CancelContactDialog
import com.workpasshub.android.ui.profile.EditContactDialog
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Synthetic component state only; no network or persistent profile data. */
@RunWith(AndroidJUnit4::class)
class ContactUnsavedUiTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val profile = ContactProfile("company", "person", 1, "111", "", "", "", "", "")

    @Test fun unchangedEditClosesWithoutConfirmation() {
        compose.activityRule.scenario.onActivity { activity -> activity.setContent {
            WorkPassTheme {
                var open by remember { mutableStateOf(true) }
                if (open) EditContactDialog(profile, { open = false }, { _, _ -> true })
                Text(if (open) "open" else "closed", Modifier.testTag("contact-test-result"))
            }
        } }
        compose.onNodeWithTag("contact-edit-close").performClick()
        compose.onNodeWithTag("contact-unsaved-discard").assertDoesNotExist()
        compose.onNodeWithTag("contact-test-result").assertTextEquals("closed")
    }

    @Test fun editCloseAndBackPreserveInputUntilDiscardConfirmed() {
        compose.activityRule.scenario.onActivity { activity -> activity.setContent {
            WorkPassTheme {
                var open by remember { mutableStateOf(true) }
                var result by remember { mutableStateOf("none") }
                if (open) EditContactDialog(profile, { open = false; result = "closed" }, { _, _ -> result = "submitted"; true })
                Text(result, Modifier.testTag("contact-test-result"))
            }
        } }
        compose.onNodeWithTag("contact-field-phone").performTextClearance()
        compose.onNodeWithTag("contact-field-phone").performTextInput("222222")
        compose.onNodeWithTag("contact-edit-close").performClick()
        compose.onNodeWithTag("contact-unsaved-keep").performClick()
        compose.onNodeWithTag("contact-field-phone").assertTextContains("222222")
        compose.onNodeWithTag("contact-test-result").assertTextEquals("none")
        Espresso.closeSoftKeyboard()
        Espresso.pressBack()
        compose.onNodeWithTag("contact-unsaved-discard").assertExists().performClick()
        compose.onNodeWithTag("contact-test-result").assertTextEquals("closed")
        compose.onNodeWithTag("contact-field-phone").assertDoesNotExist()
    }

    @Test fun withdrawalReasonCanBeKeptAndSubmittedAfterCancellingClose() {
        compose.activityRule.scenario.onActivity { activity -> activity.setContent {
            WorkPassTheme {
                var open by remember { mutableStateOf(true) }
                var result by remember { mutableStateOf("none") }
                if (open) CancelContactDialog("synthetic", { open = false; result = "closed" }, { reason -> result = reason; open = false; true })
                Text(result, Modifier.testTag("contact-test-result"))
            }
        } }
        compose.onNodeWithTag("contact-cancel-reason").performTextInput("Synthetic reason")
        compose.onNodeWithTag("contact-cancel-close").performClick()
        compose.onNodeWithTag("contact-unsaved-keep").performClick()
        compose.onNodeWithTag("contact-cancel-reason").assertTextContains("Synthetic reason")
        compose.onNodeWithTag("contact-cancel-confirm").performClick()
        compose.onNodeWithTag("contact-test-result").assertTextEquals("Synthetic reason")
    }
    @Test fun failedSubmissionKeepsEditAndReasonForRetry() {
        compose.activityRule.scenario.onActivity { activity -> activity.setContent {
            WorkPassTheme {
                var attempts by remember { mutableIntStateOf(0) }
                var open by remember { mutableStateOf(true) }
                if (open) EditContactDialog(profile, { open = false }, { _, _ ->
                    attempts++; if (attempts == 2) open = false; attempts == 2
                })
                Text(if (open) "open" else "closed", Modifier.testTag("contact-test-result"))
            }
        } }
        compose.onNodeWithTag("contact-field-phone").performTextClearance()
        compose.onNodeWithTag("contact-field-phone").performTextInput("222222")
        compose.onNodeWithTag("contact-reason").performTextInput("Synthetic reason")
        compose.onNodeWithTag("contact-submit").performClick()
        compose.onNodeWithTag("contact-submit-failed").assertExists()
        compose.onNodeWithTag("contact-field-phone").assertTextContains("222222")
        compose.onNodeWithTag("contact-reason").assertTextContains("Synthetic reason")
        compose.onNodeWithTag("contact-submit").performClick()
        compose.onNodeWithTag("contact-test-result").assertTextEquals("closed")
    }

    @Test fun failedWithdrawalKeepsReasonForRetry() {
        compose.activityRule.scenario.onActivity { activity -> activity.setContent {
            WorkPassTheme {
                var attempts by remember { mutableIntStateOf(0) }
                var open by remember { mutableStateOf(true) }
                if (open) CancelContactDialog("synthetic", { open = false }, {
                    attempts++; if (attempts == 2) open = false; attempts == 2
                })
                Text(if (open) "open" else "closed", Modifier.testTag("contact-test-result"))
            }
        } }
        compose.onNodeWithTag("contact-cancel-reason").performTextInput("Synthetic reason")
        compose.onNodeWithTag("contact-cancel-confirm").performClick()
        compose.onNodeWithTag("contact-submit-failed").assertExists()
        compose.onNodeWithTag("contact-cancel-reason").assertTextContains("Synthetic reason")
        compose.onNodeWithTag("contact-cancel-confirm").performClick()
        compose.onNodeWithTag("contact-test-result").assertTextEquals("closed")
    }

}
