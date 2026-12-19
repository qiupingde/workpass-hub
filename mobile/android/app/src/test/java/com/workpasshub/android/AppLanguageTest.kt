package com.workpasshub.android

import com.workpasshub.android.i18n.AppLanguage
import org.junit.Assert.*
import org.junit.Test

class AppLanguageTest {
    @Test fun savedTagsRoundTripAndUnknownValuesFollowSystem() {
        AppLanguage.entries.forEach { assertEquals(it, AppLanguage.fromStored(it.tag)) }
        listOf(null, "", "de", "SYSTEM", "../../bn").forEach { assertEquals(AppLanguage.SYSTEM, AppLanguage.fromStored(it)) }
    }

    @Test fun eightExplicitLanguagesOverrideEverySystemPreference() {
        assertEquals(setOf("en", "zh", "bn", "ms", "th", "hi", "my", "ta"), AppLanguage.entries.filter { it != AppLanguage.SYSTEM }.map { it.tag }.toSet())
        AppLanguage.entries.filter { it != AppLanguage.SYSTEM }.forEach {
            assertEquals(it, AppLanguage.effective(it, listOf("fr-FR", "en-US")))
        }
    }

    @Test fun systemPreferenceUsesFirstSupportedLanguageIncludingRegionTags() {
        assertEquals(AppLanguage.BENGALI, AppLanguage.effective(AppLanguage.SYSTEM, listOf("fr-FR", "bn-BD", "zh-CN")))
        assertEquals(AppLanguage.CHINESE, AppLanguage.effective(AppLanguage.SYSTEM, listOf("zh-Hans-SG", "en")))
        assertEquals(AppLanguage.TAMIL, AppLanguage.effective(AppLanguage.SYSTEM, listOf("ta_SG")))
    }

    @Test fun unsupportedAndEmptySystemPreferencesFallBackToEnglish() {
        assertEquals(AppLanguage.ENGLISH, AppLanguage.effective(AppLanguage.SYSTEM, emptyList()))
        assertEquals(AppLanguage.ENGLISH, AppLanguage.effective(AppLanguage.SYSTEM, listOf("fr", "de")))
    }
}
