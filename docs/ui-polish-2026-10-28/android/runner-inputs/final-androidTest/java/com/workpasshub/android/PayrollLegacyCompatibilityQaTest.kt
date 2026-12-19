package com.workpasshub.android

import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.data.ApiException
import com.workpasshub.android.ui.WorkPassViewModel
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.time.YearMonth
import java.util.Locale

/** The test uses only UI/core symbols already present in 0.11/0.12. It is intentionally
 * installed against an archived APK in an isolated synthetic company, never its old fixture. */
@RunWith(AndroidJUnit4::class)
class PayrollLegacyCompatibilityQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private fun text(name: String): String {
        val id = compose.activity.resources.getIdentifier(name, "string", compose.activity.packageName)
        check(id != 0); return compose.activity.getString(id)
    }
    private fun node(name: String) = compose.onNodeWithText(text(name))
    private fun waitIdle() {
        compose.waitUntil(100_000) { !model.state.value.loading && !model.state.value.busy && compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.ProgressBarRangeInfo)).fetchSemanticsNodes().isEmpty() }
    }
    @Test fun visibleWindowRefusesTheOldMonthlyRepresentationWithoutDisplayingFakeMoney() {
        assumeTrue(qa.args.getString("legacyPayrollCompatibility") == "true")
        val expected = qa.arg("expectedVersion"); assertTrue(expected in setOf("0.11.0", "0.12.0", "0.13.0"))
        assertEquals(expected, compose.activity.packageManager.getPackageInfo(compose.activity.packageName, 0).versionName)
        waitIdle()
        if (model.state.value.boot != null && model.state.value.boot!!.user.email != qa.arg("employeeEmail")) {
            compose.onNodeWithTag("nav-profile").performClick(); node("sign_out").performScrollTo().performClick(); compose.onAllNodesWithText(text("sign_out")).onLast().performClick(); waitIdle()
        }
        if(model.state.value.boot == null) {
            Thread.sleep(11_000); node("server_address").performTextReplacement(qa.arg("server")); node("email").performTextReplacement(qa.arg("employeeEmail")); node("password").performTextReplacement(qa.arg("password")); node("password").performImeAction()
            compose.waitUntil(100_000) { model.state.value.boot != null }; waitIdle()
        }
        val boot = model.state.value.boot!!
        if (boot.company!!.id != qa.arg("companyId")) {
            compose.onNodeWithText(boot.company.name).performClick(); compose.onNodeWithText(boot.companies.single { it.id == qa.arg("companyId") }.name).performScrollTo().performClick()
            compose.waitUntil(100_000) { model.state.value.boot?.company?.id == qa.arg("companyId") }; waitIdle()
        }
        compose.onNodeWithTag("nav-home").performClick(); compose.onNodeWithTag("home-list").performScrollToNode(hasText(text("view_payroll"))); node("view_payroll").performClick(); waitIdle()
        val month = model.state.value.month
        if(month != qa.arg("postingMonth")) {
            compose.onNode(hasText(month) and hasClickAction()).performScrollTo().performClick(); qa.selectDate(YearMonth.parse(qa.arg("postingMonth")).atDay(1)); waitIdle()
        }
        // Direct HTTP is auxiliary: native screenshots document the actual old-client text.
        val query = if(expected == "0.11.0") mapOf("companyId" to qa.arg("companyId"), "month" to qa.arg("postingMonth"))
            else mapOf("companyId" to qa.arg("companyId"), "view" to "payrolls", "scope" to "mine", (if(expected == "0.13.0") "postingMonth" else "period") to qa.arg("postingMonth"))
        val endpoint = when(expected) { "0.11.0" -> "api/hr/mobile/payrolls"; "0.13.0" -> "api/hr/payroll-windows"; else -> "api/hr/payroll-settlement" }
        val failure = runCatching { runBlocking { qa.api().request(endpoint, query=query) } }.exceptionOrNull()
        assertTrue(failure is ApiException && failure.status == 409 && failure.reasonCode == "payroll_upgrade_required")
        if (expected == "0.11.0") assertFalse(model.state.value.error.isNullOrBlank())
        else compose.onNodeWithText(if (Locale.getDefault().language == "zh") "发布版本或请求已变化，请刷新核对后再操作。" else "The publication or request changed. Refresh and review it before taking another action.").assertIsDisplayed()
        compose.onAllNodesWithText(qa.arg("forbiddenDisplayedAmount"), substring=true).assertCountEquals(0)
        qa.screenshot("${if(expected == "0.13.0") "m3b2" else "m3b1"}-legacy-$expected-${qa.arg("attempt")}-upgrade-gate")
    }
}
