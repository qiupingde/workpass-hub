package com.workpasshub.android

import android.content.Context
import androidx.test.platform.app.InstrumentationRegistry
import com.workpasshub.android.ui.FaceLocationPromptHistory
import java.util.UUID
import androidx.compose.material3.Button
import androidx.compose.material3.Text
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.ui.FaceLocationEntryEffect
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Synthetic callbacks; this does not exercise the Android permission controller or GPS. */
@RunWith(AndroidJUnit4::class)
class FaceLocationEntryUiTest {
    @get:Rule val compose = createComposeRule()

    @Test fun deniedReentryDoesNotRequestAgainAndManualRetryRemainsAvailable() {
        val visible = mutableStateOf(true)
        var prompted = false
        var granted = false
        var requests = 0
        var refreshes = 0
        val request: () -> Unit = { prompted = true; requests++ }
        compose.setContent {
            if (visible.value) {
                FaceLocationEntryEffect("clock_in", false, false, { granted }, { prompted }, request, { refreshes++ })
                Button(onClick = request) { Text("Retry location") }
            }
        }
        compose.waitForIdle()
        compose.runOnIdle { assertEquals(1, requests); assertEquals(0, refreshes); visible.value = false }
        compose.waitForIdle()
        compose.runOnIdle { visible.value = true }
        compose.waitForIdle()
        compose.runOnIdle { assertEquals(1, requests); assertEquals(1, refreshes) }
        compose.onNodeWithText("Retry location").performClick()
        compose.runOnIdle { assertEquals(2, requests); visible.value = false; granted = true }
        compose.waitForIdle()
        compose.runOnIdle { visible.value = true }
        compose.waitForIdle()
        compose.runOnIdle { assertEquals(2, requests); assertEquals(2, refreshes) }
    }
    @Test fun permissionPromptHistoryPersistsWithoutIdentityOrLocation() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val preferences = context.getSharedPreferences("face_prompt_test_" + UUID.randomUUID(), Context.MODE_PRIVATE)
        val first = FaceLocationPromptHistory(preferences)
        assertEquals(false, first.wasRequested())
        first.markRequested()
        val recreated = FaceLocationPromptHistory(preferences)
        assertEquals(true, recreated.wasRequested())
        assertEquals(setOf("requested"), preferences.all.keys)
    }

}
