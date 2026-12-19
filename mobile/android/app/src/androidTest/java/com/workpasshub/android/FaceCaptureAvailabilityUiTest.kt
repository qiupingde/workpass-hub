package com.workpasshub.android

import androidx.activity.compose.setContent
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.data.*
import com.workpasshub.android.i18n.AppLanguage
import com.workpasshub.android.ui.*
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Synthetic UI state; no camera, face images, or recognition service. */
@RunWith(AndroidJUnit4::class)
class FaceCaptureAvailabilityUiTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val languages get() = (compose.activity.application as WorkPassApplication).languages
    private var previous: AppLanguage? = null
    @After fun restore() { previous?.let { lang -> compose.activityRule.scenario.onActivity { languages.select(lang, it) } } }

    @Test fun requiredOptionalAndUnknownStatesShowCorrectControls() {
        previous = languages.currentState().selected
        compose.activityRule.scenario.onActivity { languages.select(AppLanguage.CHINESE, it) }
        compose.waitUntil(20_000) { languages.currentState().effective == AppLanguage.CHINESE }
        fun render(required: Boolean?, available: Boolean) {
            val face = FaceState(capabilities = FaceCapabilities(configured = true, recognitionReady = true, livenessAvailable = available, requireLiveness = required), profile = FaceProfile("synthetic", "active"))
            compose.activityRule.scenario.onActivity { activity ->
                val model = ViewModelProvider(activity)[WorkPassViewModel::class.java]
                activity.setContent { WorkPassTheme { FaceAttendanceCard(WorkPassState(face = face), model) } }
            }
            compose.waitForIdle()
        }
        render(true, false)
        compose.onNodeWithText("必须的活体检测不可用，暂时无法进行人脸采集。").assertIsDisplayed()
        compose.onNodeWithTag("face-nearby-clock-in").assertIsNotEnabled()
        compose.onNodeWithTag("face-withdraw").assertIsEnabled()
        render(false, true)
        compose.onNodeWithText("当前未要求活体检测；人脸比对无法确认真人在场。").assertIsDisplayed()
        compose.onNodeWithTag("face-nearby-clock-in").assertIsEnabled()
        render(null, true)
        compose.onNodeWithText("无法确认活体检测要求，请刷新或联系 HR。").assertIsDisplayed()
        compose.onNodeWithTag("face-nearby-clock-in").assertIsNotEnabled()
        compose.onNodeWithTag("face-withdraw").assertIsEnabled()
    }
}
