package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.data.*
import com.workpasshub.android.data.payroll.*
import com.workpasshub.android.ui.WorkPassViewModel
import com.workpasshub.android.ui.payroll.*
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.security.MessageDigest
import java.time.YearMonth
import java.util.Locale

/** Explicit isolated local fixtures. No fixture, credential, or payroll is shipped in the APK. */
@RunWith(AndroidJUnit4::class)
class LivePayrollSettlementQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private val c get() = model.payrollController
    private val cases by lazy { payrollJson.parseToJsonElement(File(compose.activity.getExternalFilesDir(null), "qa-m3a-cases.json").readText()).jsonObject }
    private fun value(key: String) = cases.getValue(key).jsonPrimitive.content
    private fun input(kind: String) = cases.getValue(kind).jsonObject
    private fun language() = if(Locale.getDefault().language == "zh") "zh" else "en"
    private fun phaseCase(kind: String) = input(kind).getValue(language()).jsonObject
    private fun JsonObject.v(key: String) = getValue(key).jsonPrimitive.content
    private fun tag(value: String) = compose.onNodeWithTag(value)
    private fun idle(allowError: Boolean = false) {
        compose.waitUntil(100_000) { !model.state.value.loading && !model.state.value.busy && c.state.value?.loading != true }
        if (!allowError) { assertNull(model.state.value.error); assertNull(c.state.value?.error) }
    }
    private fun shot(name: String) = qa.screenshot("m3a-${qa.arg("phase")}-${language()}-${qa.arg("attempt")}-$name")
    private fun click(key: String, list: String? = null, allowError: Boolean = false) {
        if(list != null) tag(list).performScrollToNode(hasTestTag(key))
        tag(key).assertIsDisplayed().performClick(); idle(allowError)
    }
    private fun tab(tab: PayrollTab) {
        if (tab !in listOf(PayrollTab.SUMMARY, PayrollTab.LINES, PayrollTab.PAYMENTS)) {
            tag("payroll-detail").performScrollToNode(hasTestTag("payroll-more")); tag("payroll-more").performClick()
        } else tag("payroll-detail").performScrollToNode(hasTestTag("payroll-tab-${tab.name.lowercase()}"))
        tag("payroll-tab-${tab.name.lowercase()}").performScrollTo().performClick(); idle()
    }
    private fun setMonth(period: String) {
        if (c.state.value!!.view != PayrollView.LIST) click("payroll-back")
        if (c.state.value!!.month != period) {
            val monthButton = hasText(c.state.value!!.month) and hasClickAction()
            tag("payroll-list").performScrollToNode(monthButton)
            compose.onNode(monthButton).performClick(); qa.selectDate(YearMonth.parse(period).atDay(1)); idle()
        }
    }
    private fun open(row: JsonObject) {
        setMonth(row.v("period")); var attempts = 0
        while(c.state.value!!.records!!.items.none { it.id == row.v("payrollId") } && attempts++ < 25 && c.state.value!!.records!!.page * 20 < c.state.value!!.records!!.total) click("payroll-list-next", "payroll-list")
        assertTrue(c.state.value!!.records!!.items.any { it.id == row.v("payrollId") })
        click("payroll-open-${row.v("payrollId")}", "payroll-list"); assertEquals(row.v("payrollId"), c.state.value!!.detail!!.id)
    }
    private fun start(role: String = "employee") {
        assumeTrue(qa.args.getString("payrollSettlement") == "true")
        assertEquals("seeded-by-real-http", value("status")); assertEquals(qa.arg("companyId"), value("companyId")); assertEquals("0.12.0", BuildConfig.VERSION_NAME)
        idle(true)
        if (model.state.value.boot != null && model.state.value.boot!!.user.email != qa.arg("${role}Email")) qa.logout()
        if (model.state.value.boot == null) {
            Thread.sleep(11_000); qa.login(role); qa.waitFor(R.string.home); idle()
        }
        val boot = model.state.value.boot!!
        if (boot.company!!.id != value("companyId")) {
            compose.onNodeWithText(boot.company.name).performClick(); compose.onNodeWithText(boot.companies.single { it.id == value("companyId") }.name).performScrollTo().performClick()
            compose.waitUntil(100_000) { model.state.value.boot?.company?.id == value("companyId") && !model.state.value.busy }; idle()
        }
        qa.nav("home"); tag("home-list").performScrollToNode(hasText(qa.text(R.string.view_payroll))); qa.node(R.string.view_payroll).performClick(); idle()
    }
    private fun finish() { qa.nav("home"); qa.logout() }
    private fun hash(value: String) = MessageDigest.getInstance("SHA-256").digest(value.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }
    private fun waitMarker(file: File, expected: String) { val until = System.currentTimeMillis() + 120_000; while(file.readText().trim() != expected && System.currentTimeMillis() < until) Thread.sleep(100); assertEquals(expected, file.readText().trim()) }

    @Test fun publishedPayrollLinesSourcesTypedBalancesAndCurrentPayments() {
        assumeTrue(qa.args.getString("phase") == "reads"); start(); val main = input("main"); open(main)
        val detail = c.state.value!!.detail!!; assertEquals(main.getValue("netCents").jsonPrimitive.long, detail.totals.netCents); assertEquals("published", detail.publicationStatus); assertEquals("employee", detail.projection); assertNull(detail.managementNote); assertNull(detail.intent); shot("published-frozen-money-current-payments")
        tab(PayrollTab.LINES); assertTrue(c.state.value!!.lines!!.total >= main.getValue("minimumLineRows").jsonPrimitive.int)
        assertTrue(c.state.value!!.lines!!.items.all { it.managementReason == null })
        val salary = c.state.value!!.lines!!.items.single { it.category == "monthly_salary" }
        tag("payroll-detail").performScrollToNode(hasTestTag("payroll-line-label-${salary.id}"))
        tag("payroll-line-label-${salary.id}").assertTextEquals(if(language() == "zh") "固定月薪" else "Monthly salary").assertIsDisplayed(); shot("localized-system-pay-title")
        val allowance = c.state.value!!.lines!!.items.single { it.category == "allowance" }
        assertEquals(PayrollExactFraction("91", "12"), allowance.quantity); assertEquals(948L, allowance.amountCents); assertEquals("hour", allowance.unit); assertEquals(125L, allowance.rate!!.minorUnits)
        tag("payroll-detail").performScrollToNode(hasText(allowance.label))
        compose.onNodeWithText("91/12 " + if(language() == "zh") "小时" else "hours").assertIsDisplayed()
        compose.onNodeWithText("SGD 9.48").assertIsDisplayed(); shot("exact-fraction-rate-rounded-lines")
        if (c.state.value!!.lines!!.total > 20) { click("payroll-lines-next", "payroll-detail"); assertEquals(2, c.state.value!!.lines!!.page); shot("lines-page-two") }
        tab(PayrollTab.SOURCES); assertTrue(c.state.value!!.sources!!.total >= main.getValue("minimumSourceRows").jsonPrimitive.int)
        var attempts = 0; while(c.state.value!!.sources!!.items.none { it.reference.key == main.v("sourceKey") } && attempts++ < 25 && c.state.value!!.sources!!.page * 20 < c.state.value!!.sources!!.total) click("payroll-sources-next", "payroll-detail")
        val source = c.state.value!!.sources!!.items.single { it.reference.key == main.v("sourceKey") }; assertTrue(source.reference.canOpenRecord)
        click("payroll-source-${source.reference.id}", "payroll-detail"); assertTrue(c.state.value!!.time != null || c.state.value!!.calculation != null || c.state.value!!.quantity != null || c.state.value!!.leave != null); shot("authorized-exact-original"); click("payroll-back")
        if (detail.provenanceCount > 0) {
            tab(PayrollTab.PROVENANCE); assertTrue(c.state.value!!.provenances!!.items.isNotEmpty()); val provenance = c.state.value!!.provenances!!.items.single { it.id == main.v("provenanceId") }
            click("payroll-provenance-${provenance.id}", "payroll-detail")
            if(main["expectAdjacentMonthSlice"]?.jsonPrimitive?.booleanOrNull == true) assertTrue(c.state.value!!.slices!!.items.any { !it.includedInPeriod })
            shot("whole-day-adjacent-month-not-double-paid")
        }
        tab(PayrollTab.LEAVE); val balances = c.state.value!!.detail!!.leaveSnapshot!!.balances
        main.getValue("expectedLeaveUnits").jsonArray.forEach { expected -> assertTrue(balances.any { it.unit == expected.jsonPrimitive.content }) }; shot("approval-posted-day-minute-balances")
        tab(PayrollTab.PAYMENTS); assertTrue(c.state.value!!.payments!!.items.all { it.managementReason == null && it.managementReference == null && !it.canReverse }); shot("current-payment-and-reversal-records")
        tab(PayrollTab.ALLOCATIONS); assertNotNull(c.state.value!!.allocations); shot("adopted-and-current-advance-allocation")
        val before = runBlocking { qa.api().payrollDetail(value("companyId"), "mine", detail.id) }; assertEquals(detail.acknowledgedAt, before.acknowledgedAt)
        finish()
    }
    @Test fun legacyAndVoidedHistoryDoNotInventPublicationOrCurrentPayability() {
        assumeTrue(qa.args.getString("phase") == "history"); start(); open(input("legacy")); val legacy = c.state.value!!.detail!!
        assertEquals("legacy_manual", legacy.mode); assertNull(legacy.publication); assertNull(legacy.publishedAt); assertEquals(input("legacy").getValue("netCents").jsonPrimitive.long, legacy.totals.netCents)
        tab(PayrollTab.LINES); assertTrue(c.state.value!!.lines!!.items.all { it.quantity == null && it.rate == null && it.unit == null }); shot("legacy-no-fabricated-quantity-publication")
        open(input("void")); val void = c.state.value!!.detail!!; assertEquals("void", void.status); assertEquals("not_payable", void.currentPayment.status); assertEquals(0L, void.currentPayment.outstandingCents); assertFalse(void.publication!!.canAcknowledge); assertEquals(input("void").getValue("netCents").jsonPrimitive.long, void.totals.netCents); tag("payroll-ack").assertDoesNotExist(); shot("published-void-history-not-payable")
        cases.getValue("hiddenIds").jsonArray.forEach { hidden -> val failure = runCatching { runBlocking { qa.api().payrollDetail(value("companyId"), "mine", hidden.jsonPrimitive.content) } }.exceptionOrNull(); assertTrue(failure is ApiException && failure.status in setOf(403, 404)) }
        finish()
    }
    private fun acknowledgeCase(kind: String) {
        val row = phaseCase(kind); open(row); val pub = c.state.value!!.detail!!.publication!!
        assertEquals(row.v("publicationId"), pub.id); assertEquals(row.getValue("contentVersion").jsonPrimitive.int, pub.contentVersion); assertNull(pub.acknowledgement)
        click("payroll-ack", "payroll-detail"); tag("payroll-ack-confirm").assertIsDisplayed().performClick()
    }
    @Test fun employeeExplicitReadAcknowledgementUsesPublishedContentVersion() {
        assumeTrue(qa.args.getString("phase") == "ack"); start(); acknowledgeCase("ack"); idle()
        val detail = c.state.value!!.detail!!; assertNotNull(detail.publication!!.acknowledgement); assertEquals("read_only", detail.publication.acknowledgement!!.meaning); assertNull(c.state.value!!.pending); shot("explicit-read-confirmed")
        val result = runBlocking { qa.api().payrollDetail(value("companyId"), "mine", detail.id) }; assertEquals(detail.publication.acknowledgement, result.publication!!.acknowledgement); finish()
    }
    @Test fun lostAcknowledgementResponseRetainsExactEncryptedIntent() {
        assumeTrue(qa.args.getString("phase") == "lose"); start(); acknowledgeCase("recovery"); idle(true)
        val pending = c.state.value!!.pending!!; assertNotNull(c.state.value!!.error); assertNull(c.state.value!!.detail)
        val stored = EncryptedPayrollJournal(compose.activity).read(pending.identity); assertEquals(pending, stored)
        val body = buildJsonObject { put("companyId", pending.identity.companyId); put("action", "acknowledge"); put("data", pending.payload()) }
        File(compose.activity.getExternalFilesDir(null), "qa-m3a-recovery-proof.json").writeText(buildJsonObject { put("requestKeyHash", hash(pending.requestKey)); put("forwardedBodyHash", hash(body.toString())); put("publicationIdHash", hash(pending.publicationId)); put("publicationVersion", pending.publicationVersion) }.toString())
        shot("unknown-ack-original-key-preserved")
    }
    @Test fun processRestartResolvesOriginalAcknowledgementByReceipt() {
        assumeTrue(qa.args.getString("phase") == "recover"); start()
        val pending = c.state.value!!.pending!!; val proof = payrollJson.parseToJsonElement(File(compose.activity.getExternalFilesDir(null), "qa-m3a-recovery-proof.json").readText()).jsonObject
        assertEquals(proof.v("requestKeyHash"), hash(pending.requestKey)); assertEquals(proof.v("publicationIdHash"), hash(pending.publicationId))
        val visible = phaseCase("recovery")["expectedVisibleAfterRecovery"]?.jsonPrimitive?.booleanOrNull ?: true
        click("payroll-recover", allowError = !visible); assertNull(c.state.value!!.pending); assertEquals("payroll_ack_committed", c.state.value!!.message); assertNull(EncryptedPayrollJournal(compose.activity).read(pending.identity))
        if (visible) assertNotNull(c.state.value!!.detail!!.publication!!.acknowledgement)
        else { assertNull(c.state.value!!.detail); assertEquals("payroll_unavailable", c.state.value!!.error) }
        val receipt = runBlocking { qa.api().payrollReceipt(value("companyId"), pending.requestKey) }; receipt.validateAcknowledgement(pending.payrollId)
        File(compose.activity.getExternalFilesDir(null), "qa-m3a-recovery-proof.json").writeText(JsonObject(proof + mapOf("recovered" to JsonPrimitive(true), "targetIdHash" to JsonPrimitive(hash(receipt.id)), "detailVisible" to JsonPrimitive(visible))).toString())
        shot("restarted-original-receipt-confirmed"); finish()
    }
    @Test fun realTcpFailureClearsPrivateAmountsAndRestoresExactHistory() {
        assumeTrue(qa.args.getString("phase") == "network"); start(); open(input("main")); val marker = File(compose.activity.getExternalFilesDir(null), "qa-m3a-network-stage.txt")
        marker.writeText("ready"); waitMarker(marker, "offline"); click("payroll-refresh", allowError = true)
        assertNull(c.state.value!!.detail); assertNull(c.state.value!!.records); assertNull(c.state.value!!.payments); assertNotNull(c.state.value!!.error); shot("tcp-error-amounts-cleared")
        marker.writeText("failed"); waitMarker(marker, "online"); click("payroll-refresh"); assertEquals(input("main").v("payrollId"), c.state.value!!.detail!!.id); shot("tcp-restored-exact-payroll"); marker.writeText("passed"); finish()
    }
    @Test fun membershipRevocationClearsPrivatePayrollThenAuthorizedRestoreWorks() {
        assumeTrue(qa.args.getString("phase") == "revoke"); start(); open(input("main")); val marker = File(compose.activity.getExternalFilesDir(null), "qa-m3a-revoke-stage.txt")
        marker.writeText("ready"); waitMarker(marker, "revoked"); click("payroll-refresh", allowError = true)
        assertNull(c.state.value!!.detail); assertNull(c.state.value!!.configuration); assertNull(c.state.value!!.records); assertNull(c.state.value!!.pending); assertEquals("payroll_unavailable", c.state.value!!.error); shot("membership-revoked-private-payroll-cleared")
        marker.writeText("failed"); waitMarker(marker, "restored"); click("payroll-refresh"); assertEquals(input("main").v("payrollId"), c.state.value!!.detail!!.id); shot("membership-restored-exact-payroll"); marker.writeText("passed"); finish()
    }
    @Test fun financeReadsExistingManagementScopeWithoutMobileFinancialWrites() {
        assumeTrue(qa.args.getString("phase") == "management"); start("finance"); assertEquals("management", c.state.value!!.scope); open(input("main")); assertEquals("management", c.state.value!!.detail!!.projection); tag("payroll-ack").assertDoesNotExist(); shot("authorized-finance-read-only-details"); tab(PayrollTab.PAYMENTS); assertNotNull(c.state.value!!.payments); shot("authorized-finance-payment-history"); finish()
    }
}
