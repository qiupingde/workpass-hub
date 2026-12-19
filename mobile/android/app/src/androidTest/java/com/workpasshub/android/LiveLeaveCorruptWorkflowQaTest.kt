package com.workpasshub.android

import androidx.activity.compose.setContent
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.workpasshub.android.data.ApiException
import com.workpasshub.android.data.WorkPassApi
import com.workpasshub.android.i18n.AppLanguage
import com.workpasshub.android.i18n.AppLanguageRuntime
import com.workpasshub.android.ui.LeaveRequestProgress
import com.workpasshub.android.ui.LocalizedErrorContent
import com.workpasshub.android.ui.WorkPassTheme
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Only runs against an explicitly seeded synthetic loopback service. */
@RunWith(AndroidJUnit4::class)
class LiveLeaveCorruptWorkflowQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val languages get() = (compose.activity.application as WorkPassApplication).languages
    private val previous by lazy { languages.currentState().selected }
    @After fun restore() { compose.activityRule.scenario.onActivity { languages.select(previous, it) } }

    @Test fun reviewerReceivesLocalizedConflictFromRealService() = runBlocking {
        val args = InstrumentationRegistry.getArguments()
        assumeTrue(args.getString("syntheticLeaveCorrupt") == "true")
        val old = previous
        val name = requireNotNull(args.getString("cookieName"))
        val value = requireNotNull(args.getString("cookieValue"))
        val company = requireNotNull(args.getString("companyId"))
        val request = requireNotNull(args.getString("requestId"))
        val cookie = Cookie.Builder().name(name).value(value).hostOnlyDomain("127.0.0.1").path("/").build()
        val jar = object : CookieJar {
            override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) = Unit
            override fun loadForRequest(url: HttpUrl) = if (url.host == "127.0.0.1" && url.port == 3479) listOf(cookie) else emptyList()
        }
        val api = WorkPassApi("http://127.0.0.1:3479", jar, AppLanguageRuntime::currentTag)
        for ((language, tag, expected) in listOf(
            Triple(AppLanguage.ENGLISH, "en", "Leave approval tasks are inconsistent. Contact HR."),
            Triple(AppLanguage.CHINESE, "zh", "请假审批任务记录不一致，请联系人事核查。")
        )) {
            compose.activityRule.scenario.onActivity { languages.select(language, it) }
            compose.waitUntil(20_000) { languages.currentState().effective.tag == tag && compose.activity.resources.configuration.locales[0].language == tag }
            val row = api.leaves(company, "review", requestId = request).items.single()
            assertEquals(true, row.snapshotIssue)
            assertEquals(false, row.canReview)
            assertEquals(false, row.canCancel)
            compose.activityRule.scenario.onActivity { activity ->
                activity.setContent { WorkPassTheme { LeaveRequestProgress(row, "Asia/Singapore") } }
            }
            compose.onNodeWithText(expected).assertIsDisplayed()
            val error = runCatching {
                api.leaveCommand(company, "review", buildJsonObject {
                    put("id", request); put("version", 1); put("decision", "approved"); put("reason", "Synthetic review")
                })
            }.exceptionOrNull() as ApiException
            assertEquals(409, error.status)
            assertEquals(tag, error.responseLanguage)
            assertEquals(expected, error.message)
            compose.activityRule.scenario.onActivity { activity ->
                activity.setContent { WorkPassTheme { LocalizedErrorContent(error.message!!, error.responseLanguage) } }
            }
            compose.onNodeWithText(expected).assertIsDisplayed()
        }
        assertEquals(old, previous)
    }
}
