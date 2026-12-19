package com.workpasshub.android.i18n

import android.app.Activity
import android.app.LocaleManager
import android.content.Context
import android.content.res.Configuration
import android.content.res.Resources
import android.os.Build
import android.os.LocaleList
import androidx.annotation.MainThread
import androidx.annotation.RequiresApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.util.Locale

data class AppLanguageState(val selected: AppLanguage, val effective: AppLanguage)

/** Preferences contain only a language tag. Account/session/password storage stays separate. */
class AppLanguageManager(context: Context) {
    private val app = context.applicationContext
    private val preferences = app.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)
    private val mutableState = MutableStateFlow(readState())
    val state: StateFlow<AppLanguageState> = mutableState.asStateFlow()

    @MainThread fun initialize() {
        if (Build.VERSION.SDK_INT >= 33) migrateToPlatform()
        AppLanguageRuntime.initialize { readState().effective.tag }
        refresh()
    }

    /** Called for OS language changes and when returning from Android's per-app settings. */
    @MainThread fun refresh() {
        val next = readState()
        mutableState.value = next
        if (Build.VERSION.SDK_INT >= 33) {
            // Android is authoritative; never reapply an old saved choice over a system setting.
            preferences.edit().putString(SELECTION, next.selected.tag).apply()
        }
        Locale.setDefault(Locale.forLanguageTag(next.effective.tag))
    }

    @MainThread fun select(language: AppLanguage, activity: Activity) {
        if (readState().selected == language) return
        if (Build.VERSION.SDK_INT >= 33) {
            platform().applicationLocales = if (language == AppLanguage.SYSTEM) LocaleList.getEmptyLocaleList()
                else LocaleList.forLanguageTags(language.tag)
            refresh()
            // LocaleManager schedules the normal Activity configuration recreation.
        } else {
            preferences.edit().putString(SELECTION, language.tag).apply()
            refresh()
            // Android retains the Activity's ViewModelStore, ongoing jobs and session objects.
            // No request cancellation, resubmission, saved password, or process restart is used.
            activity.recreate()
        }
    }

    /** Activity base contexts remain Activity-backed after the existing native-theme wrapper. */
    fun localizedContext(base: Context): Context {
        val locale = Locale.forLanguageTag(readState().effective.tag)
        val configuration = Configuration(base.resources.configuration).apply {
            setLocales(LocaleList(locale))
            setLayoutDirection(locale)
        }
        return base.createConfigurationContext(configuration)
    }

    fun currentState(): AppLanguageState = readState()

    private fun readState(): AppLanguageState {
        val selection = if (Build.VERSION.SDK_INT >= 33) {
            AppLanguage.fromStored(platform().applicationLocales[0]?.language)
        } else AppLanguage.fromStored(preferences.getString(SELECTION, null))
        val locales = if (Build.VERSION.SDK_INT >= 33) platform().systemLocales
            else Resources.getSystem().configuration.locales
        val systemTags = (0 until locales.size()).map { locales[it].toLanguageTag() }
        return AppLanguageState(selection, AppLanguage.effective(selection, systemTags))
    }

    @RequiresApi(33) private fun platform(): LocaleManager = app.getSystemService(LocaleManager::class.java)

    @RequiresApi(33) private fun migrateToPlatform() {
        if (preferences.getBoolean(PLATFORM_MIGRATED, false)) return
        val old = AppLanguage.fromStored(preferences.getString(SELECTION, null))
        if (platform().applicationLocales.isEmpty && old != AppLanguage.SYSTEM) {
            platform().applicationLocales = LocaleList.forLanguageTags(old.tag)
        }
        preferences.edit().putBoolean(PLATFORM_MIGRATED, true).apply()
    }

    companion object {
        internal const val PREFERENCES = "workpass_language"
        internal const val SELECTION = "selected_language"
        private const val PLATFORM_MIGRATED = "platform_migrated"
    }
}
