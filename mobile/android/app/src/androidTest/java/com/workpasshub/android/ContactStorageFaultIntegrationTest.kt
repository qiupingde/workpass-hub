package com.workpasshub.android

import androidx.activity.compose.setContent
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.data.*
import com.workpasshub.android.ui.WorkPassTheme
import com.workpasshub.android.ui.profile.ContactController
import com.workpasshub.android.ui.profile.ContactScreenContent
import kotlinx.coroutines.*
import okhttp3.CookieJar
import okhttp3.mockwebserver.*
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.net.InetAddress
import java.util.UUID
import java.util.concurrent.CopyOnWriteArrayList

/** Isolated UI, real controller and encrypted store with a synthetic write fault; local mock HTTP only. */
@RunWith(AndroidJUnit4::class)
class ContactStorageFaultIntegrationTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

    private class FaultStore(private val delegate: SessionStore) : PrivatePreferences {
        @Volatile var fail = true
        override fun get(name: String) = delegate.get(name)
        override fun getStrict(name: String) = delegate.getStrict(name)
        override fun putDurable(name: String, value: String?) {
            if (fail && value != null) error("synthetic write failure")
            delegate.putDurable(name, value)
        }
    }
    private class Backend(private val hasPending: Boolean) : Dispatcher() {
        val posts = CopyOnWriteArrayList<String>()
        @Volatile var personVersion = 1
        @Volatile var readStatus = 200
        override fun dispatch(request: RecordedRequest): MockResponse {
            if (request.method == "GET" && readStatus != 200) return MockResponse().setResponseCode(readStatus).setBody("{}")
            val body = if (request.method == "POST") {
                posts.add(request.body.readUtf8()); """{"code":0,"data":{"id":"request"}}"""
            } else if (request.requestUrl!!.queryParameter("scope") == "current") {
                """{"code":0,"data":{"companyId":"company","personId":"person","personVersion":$personVersion,"phone":"111","homeCountryAddress":"","singaporeAddress":"","emergencyContactName":"","emergencyContactRelationship":"","emergencyContactPhone":""}}"""
            } else {
                val rows = if (hasPending) """[{"id":"request","companyId":"company","personId":"person","applicantId":"user","beforeJson":"{\"phone\":\"111\"}","changesJson":"{\"phone\":\"222\"}","reason":"Synthetic","status":"pending","version":1,"createdAt":1}]""" else "[]"
                """{"code":0,"data":{"items":$rows,"nextCursor":null}}"""
            }
            return MockResponse().setResponseCode(200).setBody(body)
        }
    }
    private fun runFlow(withdraw: Boolean) {
        val activity = compose.activity
        val prefName = "contact-fault-" + UUID.randomUUID()
        val store = FaultStore(SessionStore(activity, prefName))
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
        val backend = Backend(withdraw)
        MockWebServer().use { server ->
            server.dispatcher = backend; server.start(InetAddress.getByName("127.0.0.1"), 0)
            val api = WorkPassApi("http://127.0.0.1:${server.port}/", CookieJar.NO_COOKIES)
            val boot = Bootstrap(User("user"), company = Company("company", "Synthetic"), membership = Membership("member", "employee", "person"), permissions = listOf("self.read"))
            val controller = ContactController(scope, { api }, { boot }, store) { }
            try {
                compose.activityRule.scenario.onActivity { it.setContent { WorkPassTheme { ContactScreenContent(controller) } }; controller.open() }
                compose.waitUntil(20_000) { controller.state.value?.let { !it.loading && (it.profile != null || it.error != null) } == true }
                assertNull(controller.state.value!!.error)
                if (withdraw) {
                    compose.onNodeWithTag("contact-cancel").performScrollTo().performClick()
                    compose.onNodeWithTag("contact-cancel-reason").performTextInput("Synthetic reason")
                    compose.onNodeWithTag("contact-cancel-confirm").performClick()
                } else {
                    compose.onNodeWithTag("contact-edit").performScrollTo().performClick()
                    compose.onNodeWithTag("contact-field-phone").performTextReplacement("222222")
                    compose.onNodeWithTag("contact-reason").performScrollTo().performTextInput("Synthetic reason")
                    compose.onNodeWithTag("contact-submit").performClick()
                }
                compose.onNodeWithTag("contact-submit-failed").assertExists()
                compose.onNodeWithTag(if (withdraw) "contact-cancel-reason" else "contact-reason").assertTextContains("Synthetic reason")
                if (!withdraw) compose.onNodeWithTag("contact-field-phone").assertTextContains("222222")
                assertTrue(backend.posts.isEmpty())
                store.fail = false
                compose.onNodeWithTag(if (withdraw) "contact-cancel-confirm" else "contact-submit").performClick()
                compose.waitUntil(20_000) { backend.posts.size == 1 && controller.state.value?.loading == false }
                assertEquals(1, backend.posts.size)
                assertTrue(backend.posts.single().contains(if (withdraw) "\"decision\":\"cancel\"" else "\"phone\":\"222222\""))
            } finally {
                compose.runOnIdle { controller.clear(); scope.cancel() }
                activity.deleteSharedPreferences(prefName)
            }
        }
    }
    private fun survivesActivityRecreation(withdraw: Boolean) {
        val prefName = "contact-recreate-" + UUID.randomUUID()
        val store = SessionStore(compose.activity, prefName)
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
        val backend = Backend(withdraw)
        MockWebServer().use { server ->
            server.dispatcher = backend; server.start(InetAddress.getByName("127.0.0.1"), 0)
            val api = WorkPassApi("http://127.0.0.1:${server.port}/", CookieJar.NO_COOKIES)
            val boot = Bootstrap(User("user"), company = Company("company", "Synthetic"), membership = Membership("member", "employee", "person"), permissions = listOf("self.read"))
            val controller = ContactController(scope, { api }, { boot }, store) { }
            try {
                compose.activityRule.scenario.onActivity { it.setContent { WorkPassTheme { ContactScreenContent(controller) } }; controller.open() }
                compose.waitUntil(20_000) { controller.state.value?.let { !it.loading && it.profile != null } == true }
                if (withdraw) {
                    compose.onNodeWithTag("contact-cancel").performScrollTo().performClick()
                    compose.onNodeWithTag("contact-cancel-reason").performTextInput("Synthetic reason")
                } else {
                    compose.onNodeWithTag("contact-edit").performScrollTo().performClick()
                    compose.onNodeWithTag("contact-field-phone").performTextReplacement("222222")
                    compose.onNodeWithTag("contact-reason").performScrollTo().performTextInput("Synthetic reason")
                }
                compose.activityRule.scenario.recreate()
                compose.activityRule.scenario.onActivity { it.setContent { WorkPassTheme { ContactScreenContent(controller) } } }
                if (!withdraw) compose.onNodeWithTag("contact-field-phone").assertTextContains("222222")
                compose.onNodeWithTag(if (withdraw) "contact-cancel-reason" else "contact-reason").assertTextContains("Synthetic reason")
                assertTrue(backend.posts.isEmpty())
                if (!withdraw) {
                    compose.onNodeWithTag("contact-submit").performClick()
                    compose.waitUntil(20_000) { backend.posts.size == 1 && controller.state.value?.loading == false }
                    assertTrue(backend.posts.single().contains("\"phone\":\"222222\""))
                }
                compose.runOnIdle { controller.clear() }
                if (withdraw) assertTrue(backend.posts.isEmpty())
                assertNull(controller.editDraft)
                assertNull(controller.cancelDraft)
            } finally {
                compose.runOnIdle { controller.clear(); scope.cancel() }
                compose.activity.deleteSharedPreferences(prefName)
            }
        }
    }
    @Test fun staleDraftCannotSubmitAgainstRefreshedProfile() {
        val prefName = "contact-stale-" + UUID.randomUUID()
        val store = SessionStore(compose.activity, prefName)
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
        val backend = Backend(false)
        MockWebServer().use { server ->
            server.dispatcher = backend; server.start(InetAddress.getByName("127.0.0.1"), 0)
            val api = WorkPassApi("http://127.0.0.1:${server.port}/", CookieJar.NO_COOKIES)
            val boot = Bootstrap(User("user"), company = Company("company", "Synthetic"), membership = Membership("member", "employee", "person"), permissions = listOf("self.read"))
            val controller = ContactController(scope, { api }, { boot }, store) { }
            try {
                compose.activityRule.scenario.onActivity { it.setContent { WorkPassTheme { ContactScreenContent(controller) } }; controller.open() }
                compose.waitUntil(20_000) { controller.state.value?.let { !it.loading && it.profile != null } == true }
                compose.onNodeWithTag("contact-edit").performScrollTo().performClick()
                compose.onNodeWithTag("contact-field-phone").performTextReplacement("222222")
                compose.onNodeWithTag("contact-reason").performScrollTo().performTextInput("Synthetic reason")
                backend.personVersion = 2
                compose.runOnIdle { controller.refresh() }
                compose.waitUntil(20_000) { controller.state.value?.profile?.personVersion == 2 && controller.state.value?.loading == false }
                compose.onNodeWithTag("contact-submit").performClick()
                compose.onNodeWithTag("contact-submit-failed").assertExists()
                compose.onNodeWithTag("contact-field-phone").assertTextContains("222222")
                assertTrue(backend.posts.isEmpty())
            } finally {
                compose.runOnIdle { controller.clear(); scope.cancel() }
                compose.activity.deleteSharedPreferences(prefName)
            }
        }
    }
    private fun failedReadHandlesDraft(withdraw: Boolean, status: Int) {
        val prefName = "contact-denied-" + UUID.randomUUID()
        val store = SessionStore(compose.activity, prefName)
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
        val backend = Backend(withdraw)
        MockWebServer().use { server ->
            server.dispatcher = backend; server.start(InetAddress.getByName("127.0.0.1"), 0)
            val api = WorkPassApi("http://127.0.0.1:${server.port}/", CookieJar.NO_COOKIES)
            val boot = Bootstrap(User("user"), company = Company("company", "Synthetic"), membership = Membership("member", "employee", "person"), permissions = listOf("self.read"))
            val controller = ContactController(scope, { api }, { boot }, store) { }
            try {
                compose.activityRule.scenario.onActivity { it.setContent { WorkPassTheme { ContactScreenContent(controller) } }; controller.open() }
                compose.waitUntil(20_000) { controller.state.value?.let { !it.loading && it.profile != null } == true }
                if (withdraw) {
                    compose.onNodeWithTag("contact-cancel").performScrollTo().performClick()
                    compose.onNodeWithTag("contact-cancel-reason").performTextInput("Synthetic reason")
                } else {
                    compose.onNodeWithTag("contact-edit").performScrollTo().performClick()
                    compose.onNodeWithTag("contact-field-phone").performTextReplacement("222222")
                }
                backend.readStatus = status
                compose.runOnIdle { controller.refresh() }
                val denied = status == 403 || status == 404
                compose.waitUntil(20_000) { controller.state.value?.let { !it.loading && it.error == if (denied) "unavailable" else "load" } == true }
                val field = compose.onNodeWithTag(if (withdraw) "contact-cancel-reason" else "contact-field-phone")
                if (denied) {
                    field.assertDoesNotExist()
                    assertNull(controller.editDraft); assertNull(controller.cancelDraft)
                } else {
                    field.assertTextContains(if (withdraw) "Synthetic reason" else "222222")
                }
                assertTrue(backend.posts.isEmpty())
            } finally {
                compose.runOnIdle { controller.clear(); scope.cancel() }
                compose.activity.deleteSharedPreferences(prefName)
            }
        }
    }
    @Test fun permissionDeniedClearsEditDraft() = failedReadHandlesDraft(false, 403)
    @Test fun unavailableRequestClearsWithdrawalDraft() = failedReadHandlesDraft(true, 404)
    @Test fun temporaryFailureKeepsEditDraft() = failedReadHandlesDraft(false, 503)
    @Test fun editSurvivesActivityRecreation() = survivesActivityRecreation(false)
    @Test fun withdrawalSurvivesActivityRecreation() = survivesActivityRecreation(true)
    @Test fun editSurvivesStorageFailureAndRetries() = runFlow(false)
    @Test fun withdrawalSurvivesStorageFailureAndRetries() = runFlow(true)
}
