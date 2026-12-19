package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.ui.WorkPassViewModel
import com.workpasshub.android.i18n.inlineText
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Synthetic bytes and a stub face service exercise the app/API, not biometric recognition. */
@RunWith(AndroidJUnit4::class)
class LiveFaceEmploymentQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private fun tag(name: String) = compose.onNodeWithTag(name)
    private fun idle() { compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && model.attendanceController.state.value?.loading != true }; assertNull(model.state.value.error); assertNull(model.attendanceController.state.value?.error) }
    @Test fun endedEmploymentShowsActionableErrorWithoutOpeningCamera() {
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
        if (model.tenantLogin.state.value.selected != null) tag("login-change-company").performScrollTo().performClick()
        tag("login-company-search").performTextReplacement("JOURNEY2026")
        compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }; assertFalse(model.tenantLogin.state.value.searchFailed)
        tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
        tag("login-employee-number").performTextReplacement(qa.arg("employeeNumber")); tag("login-password").performTextReplacement(qa.arg("password")); tag("login-password").performImeAction()
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot != null || model.state.value.error != null) }; assertNull(model.state.value.error)
        compose.runOnIdle { model.beginFace("clock_in") }
        compose.waitUntil(90_000) { model.state.value.faceSites.discovery != null || model.state.value.error != null }; idle()
        val target=qa.arg("siteId"); assertTrue(model.state.value.faceSites.discovery!!.items.any { it.id==target && it.canSelect })
        tag("face-site-$target").performScrollTo().performClick(); tag("face-site-continue").performScrollTo().performClick()
        compose.waitUntil(90_000) { model.state.value.error != null || model.state.value.faceSession != null }
        assertNull("A rejected worker must not get a camera session",model.state.value.faceSession)
        assertNull(model.state.value.photo)
        assertEquals("Your employment has not started or has ended. Contact HR.",model.state.value.error)
        compose.onNodeWithText("Your employment has not started or has ended. Contact HR.").assertIsDisplayed()
        qa.screenshot("face-ended-employment")
    }
}
