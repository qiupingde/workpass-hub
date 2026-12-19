package com.workpasshub.android

import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.ui.WorkPassViewModel
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Only sign out a session verified to be the explicitly named synthetic company. */
@RunWith(AndroidJUnit4::class)
class SyntheticClaimQaCleanupTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    @Test fun signOutVerifiedSyntheticSession() {
        val qa = QaUi(compose)
        val model = compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] }
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
        val company = model.state.value.boot?.company?.id
        if (company != null) {
            assertEquals(qa.arg("companyId"), company)
            compose.runOnIdle { model.signOut() }
            compose.waitUntil(90_000) { !model.state.value.busy && model.state.value.boot == null }
        }
    }
}
