package com.workpasshub.android

import android.app.Activity
import android.app.AlertDialog
import android.app.DatePickerDialog
import android.app.TimePickerDialog
import android.content.Context
import android.content.ContextWrapper
import androidx.activity.compose.setContent
import androidx.compose.runtime.SideEffect
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.data.WorkPassApi
import com.workpasshub.android.i18n.AppLanguage
import com.workpasshub.android.i18n.AppLanguageManager
import com.workpasshub.android.i18n.AppLanguageRuntime
import com.workpasshub.android.ui.WorkPassTheme
import com.workpasshub.android.ui.WorkPassViewModel
import kotlinx.coroutines.launch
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
import java.util.Locale
import java.util.TimeZone
import java.time.LocalDate
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

/** API26+ locale lifecycle tests; never sign in, clear sessions, or change device-wide locales. */
@RunWith(AndroidJUnit4::class)
class AppLanguageSettingsTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val languages get() = (compose.activity.application as WorkPassApplication).languages
    private var previous = AppLanguage.SYSTEM

    @Before fun rememberLanguage() { previous = languages.currentState().selected }
    @After fun restoreLanguage() { choose(previous) }

    private fun choose(language: AppLanguage) {
        compose.activityRule.scenario.onActivity { activity ->
            (activity.application as WorkPassApplication).languages.select(language, activity)
        }
        compose.waitUntil(20_000) {
            runCatching {
                val state = languages.currentState()
                state.selected == language && compose.activity.resources.configuration.locales[0].language == state.effective.tag
            }.getOrDefault(false)
        }
        compose.waitForIdle()
    }

    @Test fun actualLanguagePickerPersistsAcrossActivityAndStoreRecreation() {
        // Existing authenticated sessions are not cleared: run this login case on a logged-out fixture.
        compose.waitUntil(20_000) { compose.onAllNodesWithTag("login-artwork").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithTag("language-settings").performScrollTo().performClick()
        compose.onNodeWithTag("language-option-bn").performScrollTo().performClick().assertIsSelected()
        compose.onNodeWithTag("language-apply").performClick()
        compose.waitUntil(20_000) {
            runCatching { compose.activity.getString(R.string.language_title) == "ভাষা" }.getOrDefault(false)
        }
        compose.activityRule.scenario.recreate()
        compose.waitForIdle()
        assertEquals(AppLanguage.BENGALI, AppLanguageManager(compose.activity).currentState().selected)
        assertEquals("bn", AppLanguageRuntime.currentTag())
        compose.onNodeWithTag("language-settings").performScrollTo().performClick()
        compose.onNodeWithTag("language-option-bn").performScrollTo().assertIsSelected()
        compose.onNodeWithTag("language-cancel").performClick()
        choose(AppLanguage.SYSTEM)
        assertEquals(AppLanguage.SYSTEM, AppLanguageManager(compose.activity).currentState().selected)
    }

    @Test fun eightLanguagesReachComposeAndActivityBackedNativeDateAndTimeDialogs() {
        val titles = mapOf("en" to "Language", "zh" to "语言", "bn" to "ভাষা", "ms" to "Bahasa", "th" to "ภาษา", "hi" to "भाषा", "my" to "ဘာသာစကား", "ta" to "மொழி")
        AppLanguage.entries.filter { it != AppLanguage.SYSTEM }.forEach { language ->
            choose(language)
            val nativeContext = AtomicReference<Context?>()
            compose.activityRule.scenario.onActivity { activity ->
                assertEquals(titles[language.tag], activity.getString(R.string.language_title))
                assertEquals(language.tag, Locale.getDefault().language)
                assertEquals(language.tag, AppLanguageRuntime.currentTag())
                assertEquals(language, AppLanguageManager(activity).currentState().selected)
                activity.setContent { WorkPassTheme { val context = LocalContext.current; SideEffect { nativeContext.set(context) } } }
            }
            compose.waitUntil(10_000) { nativeContext.get() != null }
            compose.runOnIdle {
                val context = nativeContext.get()!!
                var activity: Context = context
                while (activity is ContextWrapper && activity !is Activity) activity = activity.baseContext
                assertTrue(activity is Activity)
                assertEquals(language.tag, context.resources.configuration.locales[0].language)
                val date = DatePickerDialog(context, null, 2026, 9, 28)
                date.show()
                assertEquals(language.tag, date.datePicker.context.resources.configuration.locales[0].language)
                date.dismiss()
                val time = TimePickerDialog(context, null, 9, 30, true)
                time.show()
                assertEquals(language.tag, time.context.resources.configuration.locales[0].language)
                time.dismiss()
            }
        }
    }

    @Test fun thaiNativePickersReturnGregorianDateAndUnchangedBusinessClock() {
        val originalZone = TimeZone.getDefault().id
        choose(AppLanguage.THAI)
        val nativeContext = AtomicReference<Context?>()
        compose.activityRule.scenario.onActivity { activity ->
            activity.setContent { WorkPassTheme { val context = LocalContext.current; SideEffect { nativeContext.set(context) } } }
        }
        compose.waitUntil(10_000) { nativeContext.get() != null }
        val selectedDate = AtomicReference<String?>()
        val selectedTime = AtomicReference<String?>()
        compose.runOnIdle {
            val date = DatePickerDialog(nativeContext.get()!!, { _, year, month, day ->
                selectedDate.set(LocalDate.of(year, month + 1, day).toString())
            }, 2026, 9, 28)
            date.show()
            assertEquals(2026, date.datePicker.year)
            assertEquals(9, date.datePicker.month)
            assertEquals(28, date.datePicker.dayOfMonth)
            date.datePicker.updateDate(2027, 10, 29)
            date.getButton(AlertDialog.BUTTON_POSITIVE).performClick()
        }
        // AlertDialog delivers its positive-button listener through the main-thread handler.
        compose.waitUntil(5_000) { selectedDate.get() != null }
        assertEquals("2027-11-29", selectedDate.get())
        compose.runOnIdle {
            val time = TimePickerDialog(nativeContext.get()!!, { _, hour, minute ->
                selectedTime.set("%02d:%02d".format(Locale.ROOT, hour, minute))
            }, 9, 30, true)
            time.show()
            time.getButton(AlertDialog.BUTTON_POSITIVE).performClick()
        }
        compose.waitUntil(5_000) { selectedTime.get() != null }
        assertEquals("09:30", selectedTime.get())
        assertEquals(originalZone, TimeZone.getDefault().id)
    }

    @Test fun activityLanguageChangeRetainsViewModelAndOneInFlightRequest() {
        choose(AppLanguage.ENGLISH)
        MockWebServer().use { server ->
            val release = CountDownLatch(1)
            server.dispatcher = object : Dispatcher() {
                override fun dispatch(request: RecordedRequest): MockResponse {
                    check(release.await(20, TimeUnit.SECONDS))
                    return MockResponse().setBody("{}")
                }
            }
            val api = WorkPassApi(server.url("/").newBuilder().host("127.0.0.1").build().toString(), CookieJar.NO_COOKIES)
            lateinit var probe: LanguageLifecycleProbe
            lateinit var business: WorkPassViewModel
            try {
                compose.activityRule.scenario.onActivity { activity ->
                    probe = ViewModelProvider(activity)[LanguageLifecycleProbe::class.java]
                    business = ViewModelProvider(activity)[WorkPassViewModel::class.java]
                    probe.start(api)
                }
                assertEquals("en", server.takeRequest(5, TimeUnit.SECONDS)!!.getHeader("X-Hr-Locale"))
                choose(AppLanguage.TAMIL)
                compose.activityRule.scenario.onActivity { activity ->
                    assertSame(probe, ViewModelProvider(activity)[LanguageLifecycleProbe::class.java])
                    assertSame(business, ViewModelProvider(activity)[WorkPassViewModel::class.java])
                }
                release.countDown()
                compose.waitUntil(10_000) { probe.completed == 1 }
                assertEquals(1, probe.started)
                assertEquals(1, server.requestCount)
            } finally { release.countDown() }
        }
    }
}

class LanguageLifecycleProbe : ViewModel() {
    @Volatile var started = 0
    @Volatile var completed = 0
    fun start(api: WorkPassApi) {
        started++
        viewModelScope.launch { api.request("api/language-lifecycle", raw = true); completed++ }
    }
}
