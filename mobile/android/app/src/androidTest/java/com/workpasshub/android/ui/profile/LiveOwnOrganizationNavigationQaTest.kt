package com.workpasshub.android.ui.profile

import android.os.Build
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.workpasshub.android.MainActivity
import com.workpasshub.android.WorkPassApplication
import com.workpasshub.android.data.PersistentCookieJar
import com.workpasshub.android.data.ServerAddress
import com.workpasshub.android.i18n.AppLanguage
import okhttp3.Cookie
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Restores only a temporary synthetic session on an emulator, then clears it. */
@RunWith(AndroidJUnit4::class)
class LiveOwnOrganizationNavigationQaTest {
    @get:Rule val compose = createEmptyComposeRule()
    @Test fun profileOpensOwnOrganizationFromLiveService() {
        val args = InstrumentationRegistry.getArguments()
        assumeTrue(args.getString("syntheticOrganization") == "true")
        assumeTrue(Build.HARDWARE.contains("ranchu") || Build.FINGERPRINT.contains("generic"))
        val app = ApplicationProvider.getApplicationContext<WorkPassApplication>()
        val server = ServerAddress.parse("http://127.0.0.1:3471", true)
        val jar = PersistentCookieJar(app.sessionStore, server)
        val cookie = Cookie.Builder().name(requireNotNull(args.getString("cookieName"))).value(requireNotNull(args.getString("cookieValue"))).hostOnlyDomain("127.0.0.1").path("/").build()
        jar.saveFromResponse(server, listOf(cookie))
        app.sessionStore.put("company", requireNotNull(args.getString("companyId")))
        val previousLanguage = app.languages.currentState().selected
        try {
            ActivityScenario.launch(MainActivity::class.java).use { scenario ->
                try {
                compose.waitUntil(90000) { compose.onAllNodesWithTag("nav-profile").fetchSemanticsNodes().isNotEmpty() }
                compose.onNodeWithTag("nav-profile").performClick()
                compose.waitUntil(90000) { compose.onAllNodesWithTag("open-own-organization").fetchSemanticsNodes().isNotEmpty() }
                compose.onNodeWithTag("open-own-organization").performScrollTo().performClick()
                compose.waitUntil(90000) { compose.onAllNodesWithTag("own-organization-details").fetchSemanticsNodes().isNotEmpty() }
                compose.onNodeWithText("Synthetic Operations").assertExists()
                compose.onNodeWithText("Synthetic Engineer").assertExists()
                scenario.onActivity { app.languages.select(AppLanguage.CHINESE, it) }
                compose.waitUntil(90000) { app.languages.currentState().selected == AppLanguage.CHINESE && (compose.onAllNodesWithTag("nav-profile").fetchSemanticsNodes().isNotEmpty() || compose.onAllNodesWithTag("own-organization-details").fetchSemanticsNodes().isNotEmpty()) }
                if (compose.onAllNodesWithTag("own-organization-details").fetchSemanticsNodes().isEmpty()) {
                    compose.onNodeWithTag("nav-profile").performClick()
                    compose.waitUntil(90000) { compose.onAllNodesWithTag("open-own-organization").fetchSemanticsNodes().isNotEmpty() }
                    compose.onNodeWithTag("open-own-organization").performScrollTo().performClick()
                }
                compose.waitUntil(90000) { compose.onAllNodesWithTag("own-organization-details").fetchSemanticsNodes().isNotEmpty() }
                compose.onNodeWithText("部门").assertExists()
                compose.onNodeWithText("岗位").assertExists()
                compose.onNodeWithText("合成运营部").assertExists()
                compose.onNodeWithText("合成工程师").assertExists()
                } finally {
                    scenario.onActivity { app.languages.select(previousLanguage, it) }
                }
            }
        } finally {
            jar.clear()
            app.sessionStore.put("company", null)
        }
    }
}
