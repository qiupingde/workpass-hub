package com.workpasshub.android

import androidx.activity.compose.setContent
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.workpasshub.android.data.WorkPassApi
import com.workpasshub.android.i18n.AppLanguage
import com.workpasshub.android.ui.AttendanceController
import com.workpasshub.android.ui.AttendanceCorrectionDetail
import com.workpasshub.android.ui.AttendanceEventDetail
import com.workpasshub.android.ui.WorkPassTheme
import com.workpasshub.android.ui.WorkPassViewModel
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl
import java.util.concurrent.atomic.AtomicBoolean
import org.junit.After
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Opt-in synthetic loopback service: no real face, GPS or employee. */
@RunWith(AndroidJUnit4::class)
class LiveFaceCautionCorrectionQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val languages get() = (compose.activity.application as WorkPassApplication).languages
    private var previous: AppLanguage? = null
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    @After fun cleanup() { scope.cancel(); previous?.let { lang -> compose.activityRule.scenario.onActivity { languages.select(lang, it) } } }

    @Test fun heldFaceCorrectionShowsCautionAndIndependentAdminApproves() {
        val args = InstrumentationRegistry.getArguments()
        assumeTrue(args.getString("syntheticFaceCaution") == "true")
        val company = requireNotNull(args.getString("companyId"))
        val correction = requireNotNull(args.getString("correctionId"))
        val cookie = Cookie.Builder().name(requireNotNull(args.getString("cookieName"))).value(requireNotNull(args.getString("cookieValue"))).hostOnlyDomain("127.0.0.1").path("/").build()
        val sessionEnabled = AtomicBoolean(true)
        val unauthorized = AtomicBoolean(false)
        val jar = object : CookieJar {
            override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) = Unit
            override fun loadForRequest(url: HttpUrl) = if (sessionEnabled.get() && url.host == "127.0.0.1" && url.port == 3490) listOf(cookie) else emptyList()
        }
        val api = WorkPassApi("http://127.0.0.1:3490", jar)
        val boot = runBlocking { api.bootstrap(company) }
        previous = languages.currentState().selected
        compose.activityRule.scenario.onActivity { languages.select(AppLanguage.CHINESE, it) }
        compose.waitUntil(20_000) { languages.currentState().effective == AppLanguage.CHINESE }
        lateinit var controller: AttendanceController
        compose.activityRule.scenario.onActivity { activity ->
            val runtime = ViewModelProvider(activity)[WorkPassViewModel::class.java].attendanceController.runtime
            controller = AttendanceController(scope, runtime, { api }, { boot }, { unauthorized.set(true) })
            controller.open()
            activity.setContent { WorkPassTheme { val state by controller.state.collectAsState(); state?.let { current -> Column { TextButton(onClick = controller::backDetail, modifier = Modifier.testTag("qa-attendance-back")) { Text("Back") }; if (current.event != null) AttendanceEventDetail(current, controller) else AttendanceCorrectionDetail(current, controller) } } } }
        }
        compose.waitUntil(90_000) { controller.state.value?.loading == false }
        assertNull(controller.state.value?.error)
        compose.runOnIdle { controller.correction(correction) }
        compose.waitUntil(90_000) { controller.state.value?.loading == false && controller.state.value?.correction != null }
        val before = controller.state.value!!.correction!!
        assertEquals("pending", before.status); assertTrue(before.canReview)
        assertEquals("face_verified", before.before.single().source)
        compose.onNodeWithTag("attendance-correction-detail").performScrollToNode(hasTestTag("attendance-review-reason"))
        compose.onNodeWithTag("attendance-review-reason").performTextInput("Synthetic fixture review")
        val eventId = before.before.single().id
        compose.onNodeWithTag("attendance-correction-detail").performScrollToNode(hasTestTag("attendance-correction-open-$eventId"))
        compose.onNodeWithTag("attendance-correction-open-$eventId").performClick()
        compose.waitUntil(90_000) { controller.state.value?.loading == false && controller.state.value?.event?.id == eventId }
        assertEquals(correction, controller.state.value?.correction?.id)
        compose.onNodeWithTag("attendance-event-detail").performScrollToNode(hasTestTag("attendance-face-evidence-caution"))
        compose.onNodeWithTag("attendance-face-evidence-caution").assertIsDisplayed()
        compose.onNodeWithTag("attendance-event-detail").performScrollToNode(hasTestTag("attendance-liveness-result"))
        compose.onNodeWithText("已通过已配置检测").assertIsDisplayed()
        compose.onNodeWithTag("qa-attendance-back").performClick()
        compose.waitUntil(90_000) { controller.state.value?.loading == false && controller.state.value?.event == null && controller.state.value?.correction?.id == correction }
        assertEquals(before.version, controller.state.value!!.correction!!.version)
        assertEquals("Synthetic fixture review", controller.state.value!!.reviewDraftReason)
        compose.onNodeWithTag("attendance-correction-detail").performScrollToNode(hasTestTag("attendance-face-evidence-caution"))
        compose.onNodeWithTag("attendance-face-evidence-caution").assertIsDisplayed()
        compose.onNodeWithTag("attendance-correction-detail").performScrollToNode(hasTestTag("attendance-review-reason"))
        compose.onNodeWithTag("attendance-review-reason").assertTextContains("Synthetic fixture review")
        compose.onNodeWithTag("attendance-correction-detail").performScrollToNode(hasTestTag("attendance-approve"))
        compose.onNodeWithTag("attendance-approve").performClick()
        compose.onNodeWithText(compose.activity.getString(R.string.inline_confirm_563fd5ab)).performClick()
        compose.waitUntil(90_000) { controller.state.value?.loading == false && controller.state.value?.correction?.status == "approved" }
        assertNull(controller.state.value?.error)
        assertEquals("approved", controller.state.value!!.correction!!.status)
        assertEquals("", controller.state.value!!.reviewDraftReason)
        compose.onNodeWithTag("attendance-correction-detail").performScrollToNode(hasTestTag("attendance-correction-open-$eventId"))
        compose.onNodeWithTag("attendance-correction-open-$eventId").performClick()
        compose.waitUntil(90_000) { controller.state.value?.loading == false && controller.state.value?.event?.id == eventId }
        sessionEnabled.set(false)
        compose.onNodeWithTag("qa-attendance-back").performClick()
        compose.waitUntil(90_000) { unauthorized.get() && controller.state.value == null }
        assertNull(controller.state.value)
    }
}
