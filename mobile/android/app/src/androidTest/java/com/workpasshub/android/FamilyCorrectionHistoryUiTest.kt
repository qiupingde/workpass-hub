package com.workpasshub.android

import androidx.activity.compose.setContent
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.data.*
import com.workpasshub.android.ui.WorkPassTheme
import com.workpasshub.android.ui.profile.FamilyController
import com.workpasshub.android.ui.profile.FamilyScreenContent
import kotlinx.coroutines.*
import okhttp3.CookieJar
import okhttp3.mockwebserver.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.net.InetAddress

/** Synthetic data and local mock HTTP; this is not a real service integration. */
@RunWith(AndroidJUnit4::class)
class FamilyCorrectionHistoryUiTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    @Test fun showsPendingAndProcessedOnlyForMatchingCapability() {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
        MockWebServer().use { server ->
            server.dispatcher = object : Dispatcher() {
                override fun dispatch(request: RecordedRequest): MockResponse {
                    val q = request.requestUrl!!
                    val body = when {
                        q.encodedPath == "/api/hr/family" -> """{"code":0,"data":{"companyId":"company","personId":"person","enabled":true,"items":[{"id":"f1","personId":"person","version":1,"name":"Synthetic","relation":"child","birthDate":null,"createdAt":20}],"nextCursor":null}}"""
                        q.queryParameter("view") == "capability" -> """{"code":0,"data":{"version":1,"companyId":"company","userId":"user","personId":"person"}}"""
                        q.queryParameter("view") == "detail" -> """{"code":0,"data":{"id":"pending1","companyId":"company","personId":"person","memberId":"f1","status":"pending","version":1,"createdAt":20,"before":{"name":"Original synthetic","relation":"child","birthDate":null},"proposed":{"name":"Corrected synthetic","relation":"child","birthDate":null},"reason":"Synthetic reason","stale":true,"review":null}}"""
                        q.queryParameter("status") == "closed" -> """{"code":0,"data":{"items":[{"id":"closed1","companyId":"company","personId":"person","memberId":"f1","status":"approved","version":2,"createdAt":20,"decidedAt":30}],"nextCursor":null}}"""
                        else -> """{"code":0,"data":{"items":[{"id":"pending1","companyId":"company","personId":"person","memberId":"f1","status":"pending","version":1,"createdAt":20,"decidedAt":null}],"nextCursor":null}}"""
                    }
                    return MockResponse().setBody(body)
                }
            }
            server.start(InetAddress.getByName("127.0.0.1"), 0)
            val api = WorkPassApi("http://127.0.0.1:${server.port}/", CookieJar.NO_COOKIES)
            val boot = Bootstrap(User("user"), company = Company("company", "Synthetic"), membership = Membership("member", "employee", "person"), permissions = listOf("self.read"))
            val controller = FamilyController(scope, { api }, { boot }) { }
            try {
                compose.activityRule.scenario.onActivity { it.setContent { WorkPassTheme { FamilyScreenContent(controller) } }; controller.open() }
                compose.waitUntil(20_000) { controller.state.value?.let { !it.loading && it.loaded } == true }
                compose.onNodeWithTag("family-history-pending").performScrollTo().performClick()
                compose.waitUntil(20_000) { controller.state.value?.let { !it.historyLoading && it.historyStatus == "pending" } == true }
                compose.onNodeWithTag("family-correction-pending1").performScrollTo().assertIsDisplayed()
                compose.onNodeWithTag("family-correction-view-pending1").performScrollTo().performClick()
                compose.waitUntil(20_000) { controller.state.value?.historyDetail != null }
                compose.onNodeWithTag("family-correction-stale").assertIsDisplayed()
                compose.onNodeWithText("Corrected synthetic").performScrollTo().assertIsDisplayed()
                compose.onNodeWithText("Original synthetic").performScrollTo().assertIsDisplayed()
                compose.runOnIdle { controller.closeHistoryDetail() }
                compose.onNodeWithTag("family-history-closed").performScrollTo().performClick()
                compose.waitUntil(20_000) { controller.state.value?.let { !it.historyLoading && it.historyStatus == "closed" } == true }
                compose.onNodeWithTag("family-correction-closed1").performScrollTo().assertIsDisplayed()
                compose.onNodeWithTag("family-correction-pending1").assertDoesNotExist()
            } finally { compose.runOnIdle { controller.clear(); scope.cancel() } }
        }
    }
}
