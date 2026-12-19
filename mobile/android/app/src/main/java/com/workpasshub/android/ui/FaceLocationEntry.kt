package com.workpasshub.android.ui

import android.content.SharedPreferences
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect

internal class FaceLocationPromptHistory(private val preferences: SharedPreferences) {
    fun wasRequested(): Boolean = preferences.getBoolean("requested", false)
    fun markRequested() { preferences.edit().putBoolean("requested", true).apply() }
}

/** Missing preference storage fails quiet; Android rationale recovers denials made before this version. */
internal fun faceLocationWasRequested(stored: Boolean?, systemRationale: Boolean): Boolean =
    stored != false || systemRationale

internal enum class FaceLocationEntryAction { REQUEST_PERMISSION, REFRESH_SITES }

/** A previously rejected prompt is retried only after an explicit user action. */
internal fun faceLocationEntryAction(permissionGranted: Boolean, previouslyRequested: Boolean): FaceLocationEntryAction =
    if (!permissionGranted && !previouslyRequested) FaceLocationEntryAction.REQUEST_PERMISSION else FaceLocationEntryAction.REFRESH_SITES

@Composable
internal fun FaceLocationEntryEffect(
    purpose: String?,
    hasSession: Boolean,
    hasLocation: Boolean,
    permissionGranted: () -> Boolean,
    previouslyRequested: () -> Boolean,
    requestPermission: () -> Unit,
    refreshSites: () -> Unit,
) {
    LaunchedEffect(purpose) {
        if (purpose in setOf("clock_in", "clock_out") && !hasSession && !hasLocation) {
            when (faceLocationEntryAction(permissionGranted(), previouslyRequested())) {
                FaceLocationEntryAction.REQUEST_PERMISSION -> requestPermission()
                FaceLocationEntryAction.REFRESH_SITES -> refreshSites()
            }
        }
    }
}
