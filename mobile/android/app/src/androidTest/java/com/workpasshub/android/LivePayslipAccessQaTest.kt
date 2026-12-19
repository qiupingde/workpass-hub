package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.data.ApiException
import com.workpasshub.android.data.WorkPassApi
import com.workpasshub.android.data.payroll.payrollWindowsConfiguration
import com.workpasshub.android.data.payroll.payrollWindowsSummaries
import com.workpasshub.android.ui.WorkPassViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.net.HttpURLConnection
import java.net.URL

/** Isolated local service and synthetic account only. Never runs against production. */
@RunWith(AndroidJUnit4::class)
class LivePayslipAccessQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private fun tag(name: String) = compose.onNodeWithTag(name)
    private fun ready() {
        compose.waitUntil(100_000) { !model.state.value.loading && !model.state.value.busy }
        assertNull(model.state.value.error)
    }
    private fun adminChange(enabled: Boolean, version: Int): Int = runBlocking(Dispatchers.IO) {
        val base = "http://127.0.0.1:3108/"
        val connection = URL(base + "api/hr/employee-access").openConnection() as HttpURLConnection
        connection.requestMethod = "POST"
        connection.connectTimeout = 20_000; connection.readTimeout = 30_000
        connection.setRequestProperty("Content-Type", "application/json")
        connection.setRequestProperty("Origin", "http://127.0.0.1:3108")
        connection.setRequestProperty("Cookie", qa.arg("adminCookie"))
        connection.doOutput = true
        val data = JSONObject().put("personId", qa.arg("personId")).put("membershipId", qa.arg("membershipId"))
            .put("version", version).put("enabled", enabled)
        val body = JSONObject().put("companyId", qa.arg("companyId")).put("action", "payslipAccess").put("data", data)
        connection.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
        assertEquals("admin mutation must succeed", 200, connection.responseCode)
        val response = connection.inputStream.bufferedReader().use { it.readText() }
        JSONObject(response).getJSONObject("data").getInt("version").also { connection.disconnect() }
    }
    private fun reloadCompany() {
        compose.runOnIdle { model.switchCompany(qa.arg("companyId")) }
        ready()
    }
    @Test fun adminChangeIsEnforcedByServiceAndRefreshedAndroidUi() {
        assumeTrue("Only run against an explicit isolated local fixture", qa.args.getString("payslipLive") == "true")
        ready()
        if (model.state.value.boot != null) error("Test requires a fresh isolated emulator")
        if (model.tenantLogin.state.value.selected != null) tag("login-change-company").performScrollTo().performClick()
        tag("login-company-search").performTextReplacement("JOURNEY2026")
        compose.waitUntil(100_000) { model.tenantLogin.state.value.searched || model.tenantLogin.state.value.searchFailed }
        assertFalse(model.tenantLogin.state.value.searchFailed)
        tag("login-company-${qa.arg("companyId")}").performScrollTo().performClick()
        tag("login-employee-number").performTextReplacement(qa.arg("employeeNumber"))
        tag("login-password").performTextReplacement(qa.arg("password")); tag("login-password").performImeAction()
        compose.waitUntil(100_000) { !model.state.value.loading && !model.state.value.busy && (model.state.value.boot != null || model.state.value.error != null) }
        ready()
        assertTrue(model.state.value.boot!!.capabilities.canReadOwnPayroll)
        tag("nav-payroll").assertIsDisplayed()
        val api = WorkPassApi((compose.activity.application as WorkPassApplication).sessionStore, "http://127.0.0.1:3108/", true)
        val version = adminChange(false, qa.arg("version").toInt())
        val denied = runBlocking { api.bootstrap(qa.arg("companyId")) }
        assertFalse(denied.capabilities.canReadOwnPayroll)
        assertFalse(runBlocking { api.payrollWindowsConfiguration(qa.arg("companyId")) }.canReadMine)
        val error = runCatching { runBlocking { api.payrollWindowsSummaries(qa.arg("companyId"), "mine", "2030-01", "", 1) } }.exceptionOrNull()
        assertTrue("employee payroll read must be denied: $error", error is ApiException && error.status == 403)
        reloadCompany()
        assertFalse(model.state.value.boot!!.capabilities.canReadOwnPayroll)
        tag("nav-payroll").assertDoesNotExist()
        tag("nav-time").assertIsDisplayed().performClick(); ready()
        compose.runOnIdle { model.openAttendance() }
        compose.waitUntil(100_000) { model.attendanceController.state.value?.configuration != null && model.attendanceController.state.value?.loading == false }
        assertTrue(model.attendanceController.state.value!!.configuration!!.canRecordOwn)
        compose.runOnIdle { model.closeAttendance() }; ready()
        adminChange(true, version)
        reloadCompany()
        assertTrue(model.state.value.boot!!.capabilities.canReadOwnPayroll)
        tag("nav-payroll").assertIsDisplayed()
    }
}
