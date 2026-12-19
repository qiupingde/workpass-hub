package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class ConnectionErrorSmokeTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    @Test fun unreachableLocalServiceShowsErrorAndAllowsRetry() {
        fun node(id: Int) = compose.onNodeWithText(compose.activity.getString(id))
        node(R.string.server_address).performTextReplacement("http://127.0.0.1:1")
        node(R.string.email).performTextReplacement("nobody@example.invalid")
        node(R.string.password).performTextReplacement("unavailable-service-test")
        node(R.string.password).performImeAction()
        compose.waitUntil(25_000) { compose.onAllNodesWithText(compose.activity.getString(R.string.error_title)).fetchSemanticsNodes().isNotEmpty() }
        node(R.string.request_failed).assertIsDisplayed()
        QaUi(compose).screenshot("unreachable-service")
        node(R.string.ok).performClick()
        node(R.string.sign_in).performScrollTo().assertIsEnabled()
        if (QaUi(compose).args.getString("qa") == "true") {
            val ui=QaUi(compose); ui.login(); ui.screenshot("service-recovered-home"); ui.logout()
        }
    }
}
