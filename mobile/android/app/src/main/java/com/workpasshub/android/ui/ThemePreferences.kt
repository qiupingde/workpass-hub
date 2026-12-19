package com.workpasshub.android.ui

import android.content.Context
import android.content.SharedPreferences
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/** Device appearance is deliberately separate from account credentials and sign-out cleanup. */
class ThemePreferences(context: Context) : AutoCloseable {
    private val preferences = context.applicationContext.getSharedPreferences(FILE_NAME, Context.MODE_PRIVATE)
    private val mutableMode = MutableStateFlow(readMode())
    val mode: StateFlow<ThemeMode> = mutableMode.asStateFlow()
    private val listener = SharedPreferences.OnSharedPreferenceChangeListener { _, key ->
        if (key == MODE_KEY || key == null) mutableMode.value = readMode()
    }

    init { preferences.registerOnSharedPreferenceChangeListener(listener) }

    fun select(mode: ThemeMode) {
        preferences.edit().putString(MODE_KEY, mode.storedValue).apply()
        mutableMode.value = mode
    }

    private fun readMode(): ThemeMode = ThemeMode.fromStored(
        runCatching { preferences.getString(MODE_KEY, null) }.getOrNull()
    )

    override fun close() { preferences.unregisterOnSharedPreferenceChangeListener(listener) }

    companion object {
        internal const val FILE_NAME = "workpass_appearance"
        internal const val MODE_KEY = "theme_mode"
    }
}
