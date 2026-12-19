package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.data.singaporeMonth
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.text.NumberFormat
import java.util.Currency
import java.util.Locale

@RunWith(AndroidJUnit4::class)
class LiveRolesQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    @Test fun rolesCompanySwitchSessionAndAuthoritativePayroll() {
        val ui=QaUi(compose); assumeTrue(ui.args.getString("qa")=="true")
        ui.login()
        compose.onNodeWithTag("nav-people").assertDoesNotExist()
        ui.node(R.string.record_time).assertDoesNotExist()
        ui.screenshot("employee-home")
        ui.nav("payroll")
        val pay=runBlocking { ui.api().payrolls(ui.arg("companyId"),singaporeMonth()).items.single() }
        assertEquals(333333L,pay.netCents); assertEquals(222222L,pay.unpaidCents)
        fun money(cents: Long)=NumberFormat.getCurrencyInstance(Locale.getDefault()).apply { currency=Currency.getInstance("SGD") }.format(cents/100.0)
        for(value in listOf(345678L,12345L,333333L,111111L,222222L)) compose.onNodeWithText(money(value)).performScrollTo().assertIsDisplayed()
        ui.screenshot("employee-payroll-authoritative")
        ui.selectCompany(ui.arg("companyBName")); ui.nav("payroll")
        ui.node(R.string.no_payroll).assertExists()
        compose.onNodeWithText(money(333333L)).assertDoesNotExist()
        ui.screenshot("company-b-empty-payroll")
        compose.activityRule.scenario.recreate(); ui.idle()
        compose.onNodeWithText(ui.arg("companyBName")).assertExists()
        ui.selectCompany(ui.arg("companyName")); ui.logout()
        for(role in listOf("foreman","hr","finance","caseworker","admin")) {
            ui.login(role)
            val boot=runBlocking { ui.api().bootstrap(ui.arg("companyId")) }; assertEquals(role,boot.membership!!.role)
            ui.nav("profile"); compose.onNodeWithText(ui.arg("${role}Email")).assertExists()
            ui.screenshot("role-$role"); ui.logout()
        }
        ui.waitFor(R.string.sign_in)
    }
}
