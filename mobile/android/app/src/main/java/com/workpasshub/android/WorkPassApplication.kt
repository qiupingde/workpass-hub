package com.workpasshub.android

import android.app.Application
import android.content.res.Configuration
import com.workpasshub.android.data.SessionStore
import com.workpasshub.android.i18n.AppLanguageManager
import com.workpasshub.android.i18n.InlineStrings

class WorkPassApplication : Application() {
    val languages by lazy { AppLanguageManager(this) }
    val sessionStore by lazy { SessionStore(this) }
    val attendanceRuntime by lazy { com.workpasshub.android.sync.AttendanceRuntime(this, sessionStore) }
    override fun onCreate() {
        super.onCreate()
        com.workpasshub.android.data.FaceCaptureFiles.cleanAfterProcessRestart(cacheDir)
        languages.initialize()
        InlineStrings.initialize(languages.localizedContext(this))
        // A process death during capture must not leave a biometric photo indefinitely.
        cacheDir.listFiles()?.filter { it.name.startsWith("face-capture-") && it.name.endsWith(".jpg") }
            ?.forEach { it.delete() }
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        languages.refresh()
        InlineStrings.initialize(languages.localizedContext(this))
    }
}
