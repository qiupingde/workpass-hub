package com.workpasshub.android

import android.content.Context
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import kotlinx.coroutines.runBlocking
import com.workpasshub.android.data.PersistentCookieJar
import com.workpasshub.android.data.ServerAddress
import com.workpasshub.android.data.WorkPassApi
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Run these methods in separate instrumentation processes, force-stopping between them. */
@RunWith(AndroidJUnit4::class)
class LiveSessionPersistenceQaTest {
    @get:Rule val compose=createAndroidComposeRule<MainActivity>()
    @Test fun prepareSession() {
        val ui=QaUi(compose);assumeTrue(ui.args.getString("qa")=="true");ui.login();ui.selectCompany(ui.arg("companyBName"))
        val values=compose.activity.getSharedPreferences("workpass_secure",Context.MODE_PRIVATE).all.values.map { it.toString() }
        assertTrue(values.isNotEmpty())
        assertFalse(values.any { it.contains(ui.arg("password")) || it.contains("session_token") || it.contains(ui.arg("server")) })
        ui.screenshot("session-before-process-restart")
    }
    @Test fun restoreAfterProcessRestart() {
        val ui=QaUi(compose);assumeTrue(ui.args.getString("qa")=="true");ui.waitFor(R.string.home);ui.idle()
        compose.onNodeWithText(ui.arg("companyBName")).assertExists()
        ui.nav("profile");ui.assertProfileIdentity(number = ui.arg("secondEmployeeNumber"));ui.screenshot("session-restored-process")
        val boot=runBlocking { ui.api().bootstrap() };assertEquals(ui.arg("employeeEmail"),boot.user.email)
        ui.logout()
    }
    @Test fun signedOutAfterProcessRestart() {
        val ui=QaUi(compose);assumeTrue(ui.args.getString("qa")=="true");ui.waitFor(R.string.sign_in);ui.idle()
        // A remembered server is allowed; a revoked session cannot return to the workspace.
        compose.onNodeWithTag("nav-home").assertDoesNotExist();ui.screenshot("signed-out-after-process-restart")
    }
    @Test fun prepareServerRevokedSession() {
        val ui=QaUi(compose);assumeTrue(ui.args.getString("qa")=="true");ui.login()
        val store=(compose.activity.application as WorkPassApplication).sessionStore
        val address=ServerAddress.parse(ui.arg("server"),true)
        val snapshot=PersistentCookieJar(store,address).loadForRequest(address)
        assertTrue(snapshot.isNotEmpty())
        // Revoke at the server without changing the original app's persisted CookieJar.
        val copy=object:CookieJar {
            override fun saveFromResponse(url:HttpUrl,cookies:List<Cookie>) {}
            override fun loadForRequest(url:HttpUrl)=snapshot
        }
        runBlocking { WorkPassApi(ui.arg("server"),copy).signOut() }
        assertTrue(ui.api().hasStoredCookies())
    }
    @Test fun revokedCookieAfterProcessRestartShowsExpiryAndClearsSession() {
        val ui=QaUi(compose);assumeTrue(ui.args.getString("qa")=="true");ui.waitFor(R.string.session_expired)
        ui.node(R.string.session_expired).assertIsDisplayed();ui.screenshot("server-revoked-session-error")
        ui.node(R.string.ok).performClick();ui.waitFor(R.string.sign_in);ui.idle()
        assertFalse(ui.api().hasStoredCookies());compose.onNodeWithTag("nav-home").assertDoesNotExist()
    }
}
