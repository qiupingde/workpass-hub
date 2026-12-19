package com.workpasshub.android

import androidx.compose.material3.Text
import androidx.compose.material3.Button
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.unit.dp
import androidx.compose.runtime.*
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasText
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextClearance
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.test.onNodeWithTag
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.workpasshub.android.ui.ClaimReceiptOcr
import com.workpasshub.android.ui.ClaimDraftEditor
import com.workpasshub.android.ui.ClaimReceiptEditorState
import com.workpasshub.android.ui.ClaimMileageEditor
import com.workpasshub.android.ui.ClaimMileageEditorState
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext
import java.util.concurrent.atomic.AtomicBoolean

@RunWith(AndroidJUnit4::class)
class ClaimReceiptOcrUiTest {
    @get:Rule val compose = createComposeRule()
    @Test fun lateReceiptReadFromDisposedAccountDoesNotShowInNewAccount() {
        val bytes = InstrumentationRegistry.getInstrumentation().context.assets.open("synthetic-receipt.png").use { it.readBytes() }
        val releaseOldRead = CompletableDeferred<Unit>()
        val oldReadStarted = AtomicBoolean(false)
        val oldReadFinished = AtomicBoolean(false)
        compose.setContent {
            var account by remember { mutableStateOf("old") }
            val file = buildJsonObject { put("id", account); put("mimeType", "image/png"); put("state", "active") }
            Column {
                Button(onClick = { account = "new" }) { Text("Switch synthetic account") }
                key(account) {
                    ClaimReceiptOcr(listOf(file), "SGD", false, { id ->
                        if (id == "old") {
                            oldReadStarted.set(true)
                            withContext(NonCancellable) { releaseOldRead.await() }
                            oldReadFinished.set(true)
                        }
                        bytes
                    }) { _, _ -> }
                }
            }
        }
        compose.onNodeWithText("Read linked receipt image").performClick()
        compose.waitUntil(30_000) { oldReadStarted.get() }
        compose.onNodeWithText("Switch synthetic account").performClick()
        compose.runOnIdle { releaseOldRead.complete(Unit) }
        compose.waitUntil(30_000) { oldReadFinished.get() }
        compose.waitForIdle()
        compose.onNodeWithText("Total: SGD 28.50").assertDoesNotExist()
        compose.onNodeWithText("Read linked receipt image").performClick()
        compose.waitUntil(120_000) { compose.onAllNodes(hasText("Total: SGD 28.50")).fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithText("Total: SGD 28.50").assertIsDisplayed()
    }
    @Test fun localImageCanProduceAnExplicitlySelectedUnconfirmedAmount() {
        val bytes = InstrumentationRegistry.getInstrumentation().context.assets.open("synthetic-receipt.png").use { it.readBytes() }
        val file = buildJsonObject { put("id", "synthetic-file"); put("mimeType", "image/png"); put("state", "active") }
        compose.setContent {
            var chosen by remember { mutableStateOf("") }
            var confirmed by remember { mutableStateOf(true) }
            ClaimReceiptOcr(listOf(file), "SGD", false, { bytes }) { field, value -> if (field == "amount") { chosen = value; confirmed = false } }
            Text("selected=$chosen confirmed=$confirmed")
        }
        compose.onNodeWithText("Read linked receipt image").performClick()
        compose.waitUntil(120_000) { compose.onAllNodes(hasText("Total: SGD 28.50")).fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithText("Total: SGD 28.50").performClick()
        compose.onNodeWithText("selected=28.50 confirmed=false").assertIsDisplayed()
    }
    @Test fun editorRequiresFreshConfirmationBeforeSavingSelectedValue() {
        val bytes = InstrumentationRegistry.getInstrumentation().context.assets.open("synthetic-receipt.png").use { it.readBytes() }
        val file = buildJsonObject { put("id", "synthetic-file"); put("mimeType", "image/png"); put("state", "active") }
        val receipt = buildJsonObject {
            put("occurredOn", "2030-01-07"); put("merchant", "Synthetic shop"); put("receiptNumber", "QA-12345")
            put("originalCurrency", "SGD"); put("originalCents", 1000); put("entryMode", "manual"); put("confirmedFields", true)
            put("attachmentIds", JsonArray(listOf(JsonPrimitive("synthetic-file"))))
        }
        val draft = buildJsonObject { put("purpose", "Synthetic travel"); put("receipts", JsonArray(listOf(receipt))) }
        var saved: JsonObject? = null
        compose.setContent {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                ClaimDraftEditor(draft, "SGD", false, listOf(file), { bytes }, {}, { saved = it })
            }
        }
        compose.onNodeWithText("Read linked receipt image").performScrollTo().performClick()
        compose.waitUntil(120_000) { compose.onAllNodes(hasText("Total: SGD 28.50")).fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithText("Total: SGD 28.50").performScrollTo().performClick()
        compose.onNodeWithText("Save changes").performScrollTo().performClick()
        compose.runOnIdle { assertNull(saved) }
        compose.onNode(SemanticsMatcher.keyIsDefined(SemanticsProperties.ToggleableState)).performScrollTo().performClick()
        compose.onNodeWithText("Save changes").performScrollTo().performClick()
        compose.runOnIdle {
            val row = saved!!["receipts"]!!.jsonArray.single().jsonObject
            assertEquals("2850", row["originalCents"]!!.jsonPrimitive.content)
            assertEquals("manual", row["entryMode"]!!.jsonPrimitive.content)
            assertEquals("true", row["confirmedFields"]!!.jsonPrimitive.content)
        }
    }
    @Test fun editingStateSurvivesExplicitDisposalAndRecreation() {
        val receipt = buildJsonObject {
            put("occurredOn", "2030-01-07"); put("merchant", "Synthetic shop"); put("receiptNumber", "QA-12345")
            put("originalCurrency", "SGD"); put("originalCents", 1000); put("entryMode", "manual"); put("confirmedFields", true)
            put("attachmentIds", JsonArray(emptyList()))
        }
        val draft = buildJsonObject { put("purpose", "Synthetic travel"); put("receipts", JsonArray(listOf(receipt))) }
        var saved: JsonObject? = null
        var disposals = 0
        compose.setContent {
            val editor = remember { ClaimReceiptEditorState(draft, "SGD") }
            var shown by remember { mutableStateOf(true) }
            Column(Modifier.verticalScroll(rememberScrollState())) {
                Button(onClick = { shown = !shown }) { Text("Toggle editor") }
                if (shown) {
                    DisposableEffect(Unit) { onDispose { disposals++ } }
                    ClaimDraftEditor(draft, "SGD", false, emptyList(), { byteArrayOf() }, {}, { saved = it }, editor)
                }
            }
        }
        compose.onNodeWithText("Synthetic travel").performScrollTo().performTextReplacement("Updated journey")
        compose.onNodeWithText("Synthetic shop").performScrollTo().performTextReplacement("Updated shop")
        compose.onNodeWithText("Toggle editor").performScrollTo().performClick()
        compose.runOnIdle { assertEquals(1, disposals) }
        compose.onNodeWithText("Toggle editor").performClick()
        compose.onNodeWithText("Updated journey").performScrollTo().assertIsDisplayed()
        compose.onNodeWithText("Updated shop").performScrollTo().assertIsDisplayed()
        compose.onNodeWithText("Save changes").performScrollTo().performClick()
        compose.runOnIdle { assertNull("Changed receipt must be reconfirmed", saved) }
        compose.onNode(SemanticsMatcher.keyIsDefined(SemanticsProperties.ToggleableState)).performScrollTo().performClick()
        compose.onNodeWithText("Save changes").performScrollTo().performClick()
        compose.runOnIdle {
            assertEquals("Updated journey", saved!!["purpose"]!!.jsonPrimitive.content)
            assertEquals("Updated shop", saved!!["receipts"]!!.jsonArray.single().jsonObject["merchant"]!!.jsonPrimitive.content)
        }
    }

    @Test fun mileageStateSurvivesExplicitDisposalAndRecreation() {
        val draft = buildJsonObject { put("purpose", "Synthetic travel"); put("mileage", buildJsonObject { put("meters", 1200); put("occurredOn", "2030-01-07"); put("route", "Synthetic route") }) }
        var saved: JsonObject? = null
        var disposals = 0
        compose.setContent {
            val editor = remember { ClaimMileageEditorState(draft) }
            var shown by remember { mutableStateOf(true) }
            Column(Modifier.verticalScroll(rememberScrollState())) {
                Button(onClick = { shown = !shown }) { Text("Toggle mileage") }
                if (shown) {
                    DisposableEffect(Unit) { onDispose { disposals++ } }
                    ClaimMileageEditor(draft, false, {}, { saved = it }, editor)
                }
            }
        }
        compose.onNodeWithText("Synthetic route").performScrollTo().performTextReplacement("Updated route")
        compose.onNodeWithText("Toggle mileage").performScrollTo().performClick()
        compose.runOnIdle { assertEquals(1, disposals) }
        compose.onNodeWithText("Toggle mileage").performClick()
        compose.onNodeWithText("Updated route").performScrollTo().assertIsDisplayed()
        compose.onNodeWithText("Save changes").performScrollTo().performClick()
        compose.runOnIdle { assertEquals("Updated route", saved!!["mileage"]!!.jsonObject["route"]!!.jsonPrimitive.content) }
    }
    @Test fun listScrollKeepsReceiptChanges() {
        val receipt = buildJsonObject {
            put("occurredOn", "2030-01-07"); put("merchant", "Synthetic shop"); put("receiptNumber", "QA-12345")
            put("originalCurrency", "SGD"); put("originalCents", 1000); put("entryMode", "manual"); put("confirmedFields", true)
            put("attachmentIds", JsonArray(emptyList()))
        }
        val draft = buildJsonObject { put("purpose", "Synthetic travel"); put("receipts", JsonArray(listOf(receipt))) }
        compose.setContent {
            val editor = remember { ClaimReceiptEditorState(draft, "SGD") }
            val focus = LocalFocusManager.current
            Column {
                Button(onClick = { focus.clearFocus(force = true) }) { Text("Clear focus") }
                LazyColumn(Modifier.weight(1f).testTag("test-claim-list")) {
                    item {
                        ClaimDraftEditor(draft, "SGD", false, emptyList(), { byteArrayOf() }, {}, {}, editor)
                    }
                    items((1..80).toList()) { index -> Text("Synthetic item $index", Modifier.height(120.dp)) }
                }
            }
        }
        compose.onNodeWithText("Synthetic travel").performScrollTo().performTextReplacement("Retained after scroll")
        compose.onNodeWithText("Clear focus").performClick()
        compose.onNodeWithTag("test-claim-list").performScrollToIndex(80)
        compose.onNodeWithText("Synthetic item 80").assertIsDisplayed()
        compose.onNodeWithTag("test-claim-list").performScrollToIndex(0)
        compose.onNodeWithText("Retained after scroll").performScrollTo().assertIsDisplayed()
    }
}
