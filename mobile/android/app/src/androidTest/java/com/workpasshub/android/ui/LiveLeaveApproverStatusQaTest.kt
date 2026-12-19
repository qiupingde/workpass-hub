package com.workpasshub.android.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.workpasshub.android.data.WorkPassApi
import kotlinx.coroutines.runBlocking
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Synthetic local service only; session cookies are passed at runtime and held in memory. */
@RunWith(AndroidJUnit4::class)
class LiveLeaveApproverStatusQaTest {
    @get:Rule val compose = createComposeRule()

    @Test fun completedAnyStagesShowNoFurtherActionFromServiceData() {
        val args = InstrumentationRegistry.getArguments()
        assumeTrue(args.getString("syntheticLeaveStatus") == "true")
        val address = "http://127.0.0.1:3471"
        val cookieName = requireNotNull(args.getString("cookieName"))
        fun api(cookieValue: String): WorkPassApi {
            val cookie = Cookie.Builder().name(cookieName).value(cookieValue).hostOnlyDomain("127.0.0.1").path("/").build()
            val jar = object : CookieJar {
                override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) = Unit
                override fun loadForRequest(url: HttpUrl) = if (url.host == "127.0.0.1" && url.port == 3471) listOf(cookie) else emptyList()
            }
            return WorkPassApi(address, jar)
        }
        val company = requireNotNull(args.getString("companyId"))
        val request = requireNotNull(args.getString("requestId"))
        val employee = api(requireNotNull(args.getString("employeeCookie")))
        val reviewer = api(requireNotNull(args.getString("reviewerCookie")))
        val row = runBlocking { employee.leaves(company, "mine", requestId = request, rosterV2 = true).items.single() }
        assertEquals("approved", row.status)
        assertEquals(2, row.stages.size)
        assertEquals(listOf("completed", "completed"), row.stages.map { it.status })
        assertEquals(2, row.stages.sumOf { stage -> stage.approvers.count { it.decision == "pending" } })
        val review = runBlocking { reviewer.leaves(company, "review", requestId = request, rosterV2 = true).items.single() }
        assertFalse(review.canReview)
        assertEquals(0, runBlocking { reviewer.leaves(company, "review", status = "pending", requestId = request, rosterV2 = true).items.size })
        compose.setContent { MaterialTheme { LeaveStages(row.stages, "Asia/Singapore") } }
        compose.onAllNodesWithText("No further action").assertCountEquals(2)
        compose.onAllNodesWithText("Pending").assertCountEquals(0)
    }
}
