package com.workpasshub.android

import android.app.LocaleManager
import android.os.LocaleList
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.filters.SdkSuppress
import com.workpasshub.android.i18n.AppLanguage
import com.workpasshub.android.i18n.AppLanguageRuntime
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Run separately on API33+; exercises the same platform storage used by Android App languages. */
@RunWith(AndroidJUnit4::class)
@SdkSuppress(minSdkVersion = 33)
class PlatformLanguageSettingsTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

    @Test fun platformLocaleChangesAndFollowSystemStayInSyncWithTheApp() {
        val app = compose.activity.application as WorkPassApplication
        val platform = app.getSystemService(LocaleManager::class.java)
        val previous = platform.applicationLocales
        try {
            compose.activityRule.scenario.onActivity { platform.applicationLocales = LocaleList.forLanguageTags("my") }
            compose.waitUntil(20_000) {
                runCatching { compose.activity.resources.configuration.locales[0].language == "my" && app.languages.state.value.selected == AppLanguage.BURMESE }.getOrDefault(false)
            }
            assertEquals("my", AppLanguageRuntime.currentTag())
            compose.activityRule.scenario.onActivity { app.languages.select(AppLanguage.HINDI, it) }
            compose.waitUntil(20_000) { platform.applicationLocales[0]?.language == "hi" }
            compose.activityRule.scenario.onActivity { platform.applicationLocales = LocaleList.getEmptyLocaleList() }
            compose.waitUntil(20_000) {
                runCatching { app.languages.state.value.selected == AppLanguage.SYSTEM && compose.activity.resources.configuration.locales[0].language == app.languages.currentState().effective.tag }.getOrDefault(false)
            }
            assertEquals(app.languages.currentState().effective.tag, AppLanguageRuntime.currentTag())
        } finally {
            compose.activityRule.scenario.onActivity { platform.applicationLocales = previous }
            compose.waitForIdle()
        }
    }
}
