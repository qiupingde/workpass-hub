package com.workpasshub.android

import androidx.activity.compose.setContent
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.hasTestTag
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.data.attendance.AttendanceEvent
import com.workpasshub.android.data.attendance.AttendanceLocationResult
import com.workpasshub.android.data.attendance.AttendanceCorrection
import com.workpasshub.android.i18n.AppLanguage
import com.workpasshub.android.ui.AttendanceFaceEvidenceCaution
import com.workpasshub.android.ui.AttendanceCorrectionDetail
import com.workpasshub.android.ui.AttendanceEventDetail
import com.workpasshub.android.ui.AttendanceViewState
import com.workpasshub.android.ui.WorkPassViewModel
import com.workpasshub.android.ui.WorkPassTheme
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Synthetic UI evidence only: no camera or model inference. */
@RunWith(AndroidJUnit4::class)
class AttendanceFaceEvidenceCautionUiTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val languages get() = (compose.activity.application as WorkPassApplication).languages
    private var previous: AppLanguage? = null
    @After fun restore() { previous?.let { lang -> compose.activityRule.scenario.onActivity { languages.select(lang, it) } } }

    private fun event(source: String, verified: Boolean) = AttendanceEvent(
        id = "synthetic", personId = "person", personName = "Synthetic", siteId = "site", siteName = "Site",
        kind = "clock_in", source = source, receivedAt = 0, timeAuthority = "server", businessDate = "2025-03-01",
        sessionKey = "session", disposition = "review_required", outcomeVersion = 1,
        location = AttendanceLocationResult(), faceVerified = verified,
    )

    @Test fun faceAndLegacyEvidenceWarnButManualEventsDoNot() {
        previous = languages.currentState().selected
        compose.activityRule.scenario.onActivity { languages.select(AppLanguage.CHINESE, it) }
        compose.waitUntil(20_000) { languages.currentState().effective == AppLanguage.CHINESE }
        fun render(events: List<AttendanceEvent>) {
            compose.activityRule.scenario.onActivity { it.setContent { WorkPassTheme { AttendanceFaceEvidenceCaution(events) } } }
            compose.waitForIdle()
        }
        render(listOf(event("face_verified", true)))
        compose.onNodeWithTag("attendance-face-evidence-caution").assertIsDisplayed()
        compose.onNodeWithText("人脸比对和活体检测结果不能单独证明本人到场，请结合其他证据核实后再决定。").assertIsDisplayed()
        render(listOf(event("legacy_face", false)))
        compose.onNodeWithTag("attendance-face-evidence-caution").assertIsDisplayed()
        render(listOf(event("live_manual", false)))
        compose.onNodeWithTag("attendance-face-evidence-caution").assertDoesNotExist()
    }

    @Test fun bothEventAndReviewerDetailShowFaceWarning() {
        previous = languages.currentState().selected
        compose.activityRule.scenario.onActivity { languages.select(AppLanguage.CHINESE, it) }
        compose.waitUntil(20_000) { languages.currentState().effective == AppLanguage.CHINESE }
        val event = event("face_verified", true)
        val correction = AttendanceCorrection(id = "correction", version = 1, personId = "person", personName = "Synthetic", businessDate = "2025-03-01", requestedBy = "worker", requestedByName = "Worker", createdAt = 0, status = "pending", reason = "Synthetic", sourceFingerprint = "synthetic", before = listOf(event), canReview = true)
        compose.activityRule.scenario.onActivity { activity ->
            val controller = ViewModelProvider(activity)[WorkPassViewModel::class.java].attendanceController
            activity.setContent { WorkPassTheme { AttendanceEventDetail(AttendanceViewState(companyId = "company", companyName = "Synthetic", event = event), controller) } }
        }
        compose.waitForIdle()
        compose.onNodeWithTag("attendance-event-detail").performScrollToNode(hasTestTag("attendance-face-evidence-caution"))
        compose.onNodeWithTag("attendance-face-evidence-caution").assertIsDisplayed()
        compose.onNodeWithTag("attendance-event-detail").performScrollToNode(hasTestTag("attendance-liveness-result"))
        compose.onNodeWithTag("attendance-liveness-result").assertIsDisplayed()
        compose.onNodeWithText("暂无信息").assertIsDisplayed()
        compose.activityRule.scenario.onActivity { activity ->
            val controller = ViewModelProvider(activity)[WorkPassViewModel::class.java].attendanceController
            activity.setContent { WorkPassTheme { AttendanceCorrectionDetail(AttendanceViewState(companyId = "company", companyName = "Synthetic", correction = correction), controller) } }
        }
        compose.waitForIdle()
        compose.onNodeWithTag("attendance-correction-detail").performScrollToNode(hasTestTag("attendance-face-evidence-caution"))
        compose.onNodeWithTag("attendance-face-evidence-caution").assertIsDisplayed()
        compose.onNodeWithTag("attendance-correction-detail").performScrollToNode(hasTestTag("attendance-approve"))
        compose.onNodeWithTag("attendance-approve").assertIsDisplayed()
    }
}
