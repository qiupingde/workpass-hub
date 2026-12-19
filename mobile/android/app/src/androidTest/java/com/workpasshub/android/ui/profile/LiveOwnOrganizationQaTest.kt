package com.workpasshub.android.ui.profile

import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.workpasshub.android.data.ApiException
import com.workpasshub.android.data.WorkPassApi
import kotlinx.coroutines.runBlocking
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Test-only synthetic session against a loopback service, never an actual customer. */
@RunWith(AndroidJUnit4::class)
class LiveOwnOrganizationQaTest {
    @get:Rule val compose = createComposeRule()
    @Test fun employeeReadsOwnTranslatedOrganizationAndCannotReadForeignCompany() {
        val args = InstrumentationRegistry.getArguments()
        assumeTrue(args.getString("syntheticOrganization") == "true")
        val cookie = Cookie.Builder().name(requireNotNull(args.getString("cookieName"))).value(requireNotNull(args.getString("cookieValue"))).hostOnlyDomain("127.0.0.1").path("/").build()
        val jar = object : CookieJar {
            override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) = Unit
            override fun loadForRequest(url: HttpUrl) = if (url.host == "127.0.0.1" && url.port == 3471) listOf(cookie) else emptyList()
        }
        val api = WorkPassApi("http://127.0.0.1:3471", jar)
        val company = requireNotNull(args.getString("companyId"))
        val foreign = requireNotNull(args.getString("foreignCompanyId"))
        val boot = runBlocking { api.bootstrap(company) }
        assertTrue(boot.capabilities.canReadOwnOrganization)
        val data = runBlocking { api.ownOrganization(company) }
        assertEquals(boot.membership?.personId, data.personId)
        assertEquals("Synthetic Operations", data.department?.name)
        assertEquals("Synthetic Engineer", data.position?.name)
        try { runBlocking { api.ownOrganization(foreign) }; fail("cross-tenant read was accepted") }
        catch (error: ApiException) { assertEquals(403, error.status) }
        val language = mutableStateOf("en")
        compose.setContent { MaterialTheme { OwnOrganizationDetails(data, language.value) } }
        compose.onNodeWithText("Synthetic Operations").assertExists()
        compose.onNodeWithText("Synthetic Engineer").assertExists()
        compose.runOnIdle { language.value = "zh" }
        compose.onNodeWithText("合成运营部").assertExists()
        compose.onNodeWithText("合成工程师").assertExists()
    }
}
