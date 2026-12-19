package com.workpasshub.android

import androidx.activity.compose.setContent
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import com.workpasshub.android.ui.ClaimAttachmentDescription
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Rule
import org.junit.Test

class ClaimAttachmentAssociationUiTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

    @Test fun showsReceiptNumbersAndUnlinkedFiles() {
        val draft = Json.parseToJsonElement("""{"receipts":[{"attachmentIds":["a","b"]},{"attachmentIds":["c","d"]}]}""").jsonObject
        compose.activityRule.scenario.onActivity { activity ->
            activity.setContent {
                androidx.compose.foundation.layout.Column {
                    ClaimAttachmentDescription(draft, "a", "image/a")
                    ClaimAttachmentDescription(draft, "d", "image/d")
                    ClaimAttachmentDescription(draft, "unlinked", "image/unlinked")
                }
            }
        }
        compose.onNodeWithText(compose.activity.getString(R.string.claim_edit_4, 1)).assertExists()
        compose.onNodeWithText(compose.activity.getString(R.string.claim_edit_4, 2)).assertExists()
        compose.onNodeWithText(compose.activity.getString(R.string.claim_file_unlinked)).assertExists()
    }
}
