package com.workpasshub.android

import androidx.compose.runtime.mutableStateOf
import androidx.compose.foundation.layout.Column
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.workpasshub.android.ui.InboxTimestamp
import com.workpasshub.android.ui.InboxDate
import com.workpasshub.android.ui.ReassignmentTruncationWarning
import com.workpasshub.android.ui.payroll.PayrollDateDisplay
import java.time.Instant
import org.junit.Rule
import org.junit.Test
import org.junit.Assert.assertEquals
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class InboxTimestampUiTest {
    @get:Rule val compose = createComposeRule()

    @Test fun incompleteListsShowSeparateActionsAndRespectBusyState() {
        var action = ""
        val enabled = mutableStateOf(true)
        compose.setContent { Column {
            ReassignmentTruncationWarning(true, enabled.value) { action = "review" }
            ReassignmentTruncationWarning(false, enabled.value) { action = "mine" }
        } }
        compose.onNodeWithTag("inbox-reviewer-truncated").assertIsDisplayed()
        compose.onNodeWithTag("inbox-owner-truncated").assertIsDisplayed()
        compose.onNodeWithTag("inbox-reviewer-truncated-open").performClick()
        compose.runOnIdle { assertEquals("review", action) }
        compose.onNodeWithTag("inbox-owner-truncated-open").performClick()
        compose.runOnIdle { assertEquals("mine", action); enabled.value = false }
        compose.onNodeWithTag("inbox-owner-truncated-open").assertIsNotEnabled()
    }

    @Test fun regularLeaveDateFollowsSelectedLanguage() {
        val language = mutableStateOf("zh")
        compose.setContent { InboxDate("leave", "leave", "2026-10-28", Modifier.testTag("business-date"), language.value) }
        compose.onNodeWithTag("business-date").assertTextEquals("2026年10月28日")
        compose.runOnIdle { language.value = "en" }
        compose.onNodeWithTag("business-date").assertTextEquals(requireNotNull(PayrollDateDisplay.date("2026-10-28", "en")))
    }

    @Test fun companyChangesUpdateTimestampAndInvalidZoneDoesNotGuess() {
        val timestamp = Instant.parse("2026-10-28T01:30:00Z").toEpochMilli()
        val zone = mutableStateOf<String?>("Asia/Singapore")
        compose.setContent { InboxTimestamp(timestamp, zone.value, Modifier.testTag("notification-time"), "zh") }
        compose.onNodeWithTag("notification-time").assertTextEquals("2026年10月28日 09:30")
        compose.runOnIdle { zone.value = "America/Los_Angeles" }
        compose.onNodeWithTag("notification-time").assertTextEquals("2026年10月27日 18:30")
        compose.runOnIdle { zone.value = "bad-zone" }
        val missing = InstrumentationRegistry.getInstrumentation().targetContext.getString(R.string.inline_not_provided_d03268a3)
        compose.onNodeWithTag("notification-time").assertTextEquals(missing)
    }
}
