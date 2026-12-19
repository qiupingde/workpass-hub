package com.workpasshub.android

import androidx.activity.compose.setContent
import androidx.compose.material3.Text
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.TextButton
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.data.ApiException
import com.workpasshub.android.data.WorkPassApi
import com.workpasshub.android.i18n.AppLanguage
import com.workpasshub.android.i18n.AppLanguageRuntime
import com.workpasshub.android.ui.LocalizedErrorContent
import com.workpasshub.android.ui.WorkPassTheme
import com.workpasshub.android.ui.friendlyMessage
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.buildJsonObject
import okhttp3.CookieJar
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

@RunWith(AndroidJUnit4::class)
class LocalizedErrorContentTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val languages get() = (compose.activity.application as WorkPassApplication).languages
    private var previous = AppLanguage.SYSTEM
    @Before fun rememberLanguage() { previous = languages.currentState().selected }
    @After fun restoreLanguage() { choose(previous) }
    private fun choose(language: AppLanguage) {
        compose.activityRule.scenario.onActivity { languages.select(language, it) }
        compose.waitUntil(20_000) {
            runCatching { compose.activity.resources.configuration.locales[0].language == languages.currentState().effective.tag }.getOrDefault(false)
        }
        compose.waitForIdle()
    }

    @Test fun oldLanguageReplyIsCollapsedThenDisclosedWithoutRepeatingRequest() = runBlocking {
        choose(AppLanguage.ENGLISH)
        MockWebServer().use { server ->
            val release = CountDownLatch(1)
            val original = "Balance changed; review the new balance."
            server.dispatcher = object : Dispatcher() {
                override fun dispatch(request: RecordedRequest): MockResponse {
                    check(release.await(20, TimeUnit.SECONDS))
                    return MockResponse().setResponseCode(409).setHeader("Content-Language", "en")
                        .setBody("""{"code":-1,"message":"$original"}""")
                }
            }
            val api = WorkPassApi(server.url("/").newBuilder().host("127.0.0.1").build().toString(), CookieJar.NO_COOKIES, AppLanguageRuntime::currentTag)
            try {
                val pending = async(Dispatchers.IO) { runCatching { api.request("api/localized-error", buildJsonObject {}) } }
                assertEquals("POST", server.takeRequest(5, TimeUnit.SECONDS)!!.method)
                choose(AppLanguage.THAI)
                release.countDown()
                val error = pending.await().exceptionOrNull() as ApiException
                assertEquals("en", error.responseLanguage)
                compose.activityRule.scenario.onActivity { activity ->
                    activity.setContent { WorkPassTheme { LocalizedErrorContent(error.message!!, error.responseLanguage) } }
                }
                compose.onNodeWithText(compose.activity.getString(R.string.language_error_received)).assertIsDisplayed()
                compose.onNodeWithText(original).assertDoesNotExist()
                compose.onNodeWithTag("server-error-details-toggle").performClick()
                compose.onNodeWithTag("server-error-original").assertTextEquals(original).assertIsDisplayed()
                compose.onNodeWithText(compose.activity.getString(R.string.language_server_original, "English")).assertIsDisplayed()
                compose.onNodeWithTag("server-error-details-toggle").performClick()
                compose.onNodeWithText(original).assertDoesNotExist()
                assertEquals(1, server.requestCount)
                // A stable code always resolves directly in the current language, regardless of old metadata.
                compose.activityRule.scenario.onActivity { activity ->
                    activity.setContent { WorkPassTheme { LocalizedErrorContent("request_failed", "en") } }
                }
                compose.onNodeWithText(compose.activity.getString(R.string.request_failed)).assertIsDisplayed()
                compose.onNodeWithTag("server-error-details-toggle").assertDoesNotExist()
                assertEquals(1, server.requestCount)
            } finally { release.countDown() }
        }
    }

    @Test fun damagedLeaveWorkflowShowsServerConflictInSelectedLanguage() = runBlocking {
        MockWebServer().use { server ->
            val cases = listOf(
                Triple(AppLanguage.ENGLISH, "en", "Leave approval tasks are inconsistent. Contact HR."),
                Triple(AppLanguage.CHINESE, "zh", "请假审批任务记录不一致，请联系人事核查。")
            )
            val api = WorkPassApi(server.url("/").newBuilder().host("127.0.0.1").build().toString(), CookieJar.NO_COOKIES, AppLanguageRuntime::currentTag)
            for ((language, tag, message) in cases) {
                choose(language)
                server.enqueue(MockResponse().setResponseCode(409).setHeader("Content-Language", tag)
                    .setBody("""{"code":-1,"message":"$message"}"""))
                val error = runCatching { api.leaveCommand("synthetic-company", "review", buildJsonObject { }) }.exceptionOrNull() as ApiException
                val request = server.takeRequest(5, TimeUnit.SECONDS)!!
                assertEquals("/api/hr/mobile/leave", request.path)
                assertEquals(tag, request.getHeader("X-Hr-Locale"))
                assertEquals(409, error.status)
                assertEquals(tag, error.responseLanguage)
                compose.activityRule.scenario.onActivity { activity ->
                    activity.setContent { WorkPassTheme { LocalizedErrorContent(error.message!!, error.responseLanguage) } }
                }
                compose.onNodeWithText(message).assertIsDisplayed()
                compose.onNodeWithTag("server-error-details-toggle").assertDoesNotExist()
            }
            assertEquals(2, server.requestCount)
        }
    }

    @Test fun faceReceiptCodeResolvesWhenItIsRenderedAfterLanguageChange() {
        val code = "attendance_receipt:accepted"
        choose(AppLanguage.ENGLISH)
        val english = compose.activity.getString(R.string.inline_evidence_accepted_not_approved_payable_tim_16109f72)
        compose.activityRule.scenario.onActivity { it.setContent { WorkPassTheme { Text(friendlyMessage(code)) } } }
        compose.onNodeWithText(english).assertIsDisplayed()
        choose(AppLanguage.CHINESE)
        val chinese = compose.activity.getString(R.string.inline_evidence_accepted_not_approved_payable_tim_16109f72)
        assertNotEquals(english, chinese)
        compose.activityRule.scenario.onActivity { it.setContent { WorkPassTheme { Text(friendlyMessage(code)) } } }
        compose.onNodeWithText(chinese).assertIsDisplayed()
        compose.onNodeWithText(english).assertDoesNotExist()
    }

    @Test fun longServiceErrorScrollsWithinDialogAndKeepsConfirmationVisible() {
        choose(AppLanguage.ENGLISH)
        val original = "பதிவை மீண்டும் சரிபார்க்கவும்.\n".repeat(60).take(ApiException.MESSAGE_LIMIT)
        val close = compose.activity.getString(R.string.ok)
        compose.activityRule.scenario.onActivity { activity ->
            activity.setContent { WorkPassTheme {
                AlertDialog(onDismissRequest = {}, title = { Text("Error") },
                    text = { LocalizedErrorContent(original, "ta") },
                    confirmButton = { TextButton(onClick = {}) { Text(close) } })
            } }
        }
        compose.onNodeWithTag("server-error-details-toggle").performClick()
        compose.onNodeWithTag("server-error-original").assertTextEquals(original)
        val scroll = compose.onNodeWithTag("server-error-scroll").fetchSemanticsNode().config[SemanticsProperties.VerticalScrollAxisRange]
        assertTrue("Long details must scroll rather than cover dialog actions", scroll.maxValue() > 0f)
        compose.onNodeWithTag("server-error-scroll").performTouchInput { swipeUp() }
        compose.onNodeWithText(close).assertIsDisplayed()
    }
}
