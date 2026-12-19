package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.i18n.AppLanguage
import com.workpasshub.android.ui.WorkPassViewModel
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Two phases surround an independent HR browser review against isolated synthetic data. */
@RunWith(AndroidJUnit4::class)
class LiveContactWebReviewQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model get() = compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] }
    private fun tag(value: String) = compose.onNodeWithTag(value)

    @Test fun employeeSubmitsOrReadsWebApprovedContact() {
        assumeTrue(qa.args.getString("contactWebLive") == "true")
        val app = compose.activity.application as WorkPassApplication
        compose.activityRule.scenario.onActivity { app.languages.select(AppLanguage.CHINESE, it) }
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy }
        if (model.tenantLogin.state.value.selected != null) tag("login-change-company").performScrollTo().performClick()
        tag("login-company-search").performTextReplacement(qa.arg("companySearch"))
        compose.waitUntil(90_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
        assertFalse(model.tenantLogin.state.value.searchFailed)
        tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
        tag("login-employee-number").performTextReplacement(qa.arg("workerNumber"))
        tag("login-password").performTextReplacement(qa.arg("password")); tag("login-password").performImeAction()
        compose.waitUntil(90_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot != null || model.state.value.error != null) }
        assertNull(model.state.value.error)
        qa.nav("profile"); tag("open-contact").performScrollTo().performClick()
        compose.waitUntil(90_000) { model.contactController.state.value?.let { !it.loading && (it.profile != null || it.error != null) } == true }
        assertNull(model.contactController.state.value!!.error)
        when (qa.arg("phase")) {
            "submit" -> {
                val old = model.contactController.state.value!!.profile!!.phone
                assertNotEquals("81234567", old)
                tag("contact-edit").performScrollTo().performClick()
                tag("contact-field-phone").performScrollTo().performTextReplacement("81234567")
                tag("contact-reason").performScrollTo().performTextReplacement("Synthetic Android request")
                tag("contact-submit").assertIsEnabled().performClick()
                compose.waitUntil(90_000) { model.contactController.state.value?.let { !it.loading && it.items.any { item -> item.status == "pending" } } == true }
                assertEquals(old, model.contactController.state.value!!.profile!!.phone)
                assertNull(model.contactController.state.value!!.error)
            }
            "approved" -> {
                compose.waitUntil(90_000) { model.contactController.state.value?.let { !it.loading && it.items.any { item -> item.status == "approved" } } == true }
                assertEquals("81234567", model.contactController.state.value!!.profile!!.phone)
                assertNull(model.contactController.state.value!!.error)
            }
            else -> error("Unexpected isolated test phase")
        }
    }
}
