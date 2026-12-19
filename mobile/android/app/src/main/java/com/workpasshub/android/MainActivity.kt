package com.workpasshub.android

import android.os.Bundle
import android.content.Context
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.lifecycle.viewmodel.compose.viewModel
import com.workpasshub.android.ui.WorkPassApp
import com.workpasshub.android.ui.WorkPassTheme
import com.workpasshub.android.ui.WorkPassViewModel
import com.workpasshub.android.i18n.InlineStrings

class MainActivity : ComponentActivity() {
    private lateinit var nativeActivityBase: Context
    fun activityPrintService() = nativeActivityBase.getSystemService(Context.PRINT_SERVICE) as? android.print.PrintManager
    override fun attachBaseContext(newBase: Context) {
        nativeActivityBase = newBase
        val app = newBase.applicationContext as WorkPassApplication
        super.attachBaseContext(app.languages.localizedContext(newBase))
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        (application as WorkPassApplication).languages.refresh()
        InlineStrings.initialize(this)
        enableEdgeToEdge()
        setContent { WorkPassTheme { WorkPassApp(viewModel<WorkPassViewModel>()) } }
    }

    override fun onResume() {
        super.onResume()
        (application as WorkPassApplication).languages.refresh()
        InlineStrings.initialize(this)
    }
}
