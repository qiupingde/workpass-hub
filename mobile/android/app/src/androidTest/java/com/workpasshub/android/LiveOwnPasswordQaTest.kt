package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import android.graphics.Bitmap
import java.io.File
import com.workpasshub.android.ui.Destination
import com.workpasshub.android.ui.WorkPassViewModel
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Runs only against an isolated synthetic fixture: it changes that account's password. */
@RunWith(AndroidJUnit4::class)
class LiveOwnPasswordQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model get() = compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] }
    private fun tag(name: String) = compose.onNodeWithTag(name)
    private fun idle() = compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
    private fun login(password: String) {
        tag("login-employee-number").performTextReplacement(qa.arg("employeeNumber"))
        tag("login-password").performTextReplacement(password)
        tag("login-password").performImeAction()
        idle()
    }
    @Test fun employeeCanChangePasswordAndOldCredentialIsRejected() {
        val initial = qa.arg("password")
        val replacement = "SyntheticChangedPassword2026!"
        idle()
        if (model.tenantLogin.state.value.selected != null) tag("login-change-company").performScrollTo().performClick()
        tag("login-company-search").performTextReplacement(qa.arg("companySearch"))
        compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
        assertFalse(model.tenantLogin.state.value.searchFailed)
        tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
        login(initial)
        assertNotNull(model.state.value.boot)
        val active = model
        compose.runOnIdle { active.navigate(Destination.PROFILE) }
        compose.onNodeWithText(compose.activity.getString(R.string.account_security)).performScrollTo().performClick()
        tag("own-password-open").performScrollTo().performClick()
        InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot().let { bitmap ->
            File(compose.activity.getExternalFilesDir(null), "qa-own-password-dialog.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
            bitmap.recycle()
        }
        tag("own-password-current").performTextReplacement("IncorrectSyntheticPassword2026!")
        tag("own-password-new").performTextReplacement(replacement)
        tag("own-password-confirm").performTextReplacement(replacement)
        tag("own-password-submit").performClick()
        idle()
        assertEquals("current_password_unverified", model.state.value.error)
        assertNotNull("Wrong password must not sign out the employee", model.state.value.boot)
        compose.onNodeWithText(compose.activity.getString(R.string.ok)).performClick()
        tag("own-password-current").performTextReplacement(initial)
        tag("own-password-submit").performClick()
        idle()
        assertNull(model.state.value.error)
        tag("own-password-current").assertDoesNotExist()
        compose.runOnIdle { active.signOut() }
        idle()
        assertNull(model.state.value.boot)
        login(initial)
        assertNull(model.state.value.boot)
        assertEquals("employee_login_error", model.state.value.error)
        compose.onNodeWithText(compose.activity.getString(R.string.ok)).performClick()
        login(replacement)
        assertNotNull(model.state.value.boot)
        assertNull(model.state.value.error)
    }
}
