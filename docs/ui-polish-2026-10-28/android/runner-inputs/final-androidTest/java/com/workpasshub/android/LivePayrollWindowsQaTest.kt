package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.semantics.SemanticsProperties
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
class LivePayrollWindowsQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private val c get() = model.payrollController
    private val cases by lazy { payrollJson.parseToJsonElement(File(compose.activity.getExternalFilesDir(null), "qa-m3b1-cases.json").readText()).jsonObject }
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
    private fun shot(name: String) = qa.screenshot("m3b1-${qa.arg("phase")}-${language()}-${qa.arg("attempt")}-$name")
    private fun click(key: String, list: String? = null, allowError: Boolean = false) {
        if(list != null) tag(list).performScrollToNode(hasTestTag(key))
        tag(key).assertIsDisplayed().performClick(); idle(allowError)
    }
    private fun tab(tab: PayrollTab) { tag("payroll-tab-${tab.name.lowercase()}").performScrollTo().performClick(); idle() }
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
        assumeTrue(qa.args.getString("payrollWindows") == "true")
        assertEquals("seeded-by-real-http", value("status")); assertEquals(qa.arg("companyId"), value("companyId")); assertEquals("0.13.0", BuildConfig.VERSION_NAME)
        idle(true)
        if (model.state.value.boot != null && model.state.value.boot!!.user.email != qa.arg("${role}Email")) qa.logout()
        if (model.state.value.boot == null) {
            Thread.sleep(11_000); qa.node(R.string.server_address).performTextReplacement(qa.arg("server")); qa.node(R.string.email).performTextReplacement(qa.arg("${role}Email")); qa.node(R.string.password).performTextReplacement(qa.arg("password")); qa.node(R.string.password).performImeAction(); qa.waitFor(R.string.home); idle()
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

    @Test fun publishedWindowsSeparateCoveragePostingRoundingAndDeferredAllowance() {
        assumeTrue(qa.args.getString("phase") == "reads"); start(); val main = input("main"); open(main)
        val detail = c.state.value!!.detail!!; val period = detail.windowPeriod!!
        assertEquals("regular_window", period.kind); assertEquals(main.v("startOn"), period.startOn); assertEquals(main.v("endOn"), period.endOn); assertEquals(main.v("period"), period.postingMonth)
        assertEquals(main.getValue("netCents").jsonPrimitive.long, detail.totals.netCents); assertNull(detail.intent); assertNull(detail.managementNote)
        shot("coverage-posting-planned-payment")
        tab(PayrollTab.LINES); val line = c.state.value!!.lines!!.items.single { it.id == main.v("roundingLineId") }
        val rounding = line.windowRounding!!; assertEquals("current_only", rounding.disclosure); assertNull(rounding.prior); assertNull(rounding.cumulative)
        assertEquals(main.getValue("allocatedCents").jsonPrimitive.long, rounding.current.allocatedCents)
        assertEquals(main.getValue("roundingAdjustmentCents").jsonPrimitive.long, rounding.current.roundingAdjustmentCents)
        tag("payroll-detail").performScrollToNode(hasTestTag("payroll-line-label-${line.id}")); tag("payroll-line-label-${line.id}").assertIsDisplayed(); shot("current-only-line-allocation")
        tab(PayrollTab.ROUNDING); assertTrue(c.state.value!!.roundingAllocations!!.items.isNotEmpty()); assertTrue(c.state.value!!.roundingAllocations!!.items.all { it.payrollId == detail.id && it.rounding.prior == null && it.rounding.cumulative == null }); shot("immutable-current-share-rounding")
        open(input("firstHalf")); tab(PayrollTab.DEFERRED)
        val deferred = c.state.value!!.deferredAllowances!!.items.single { it.statementId == input("firstHalf").v("deferredStatementId") }
        assertEquals("payroll_fixed_allowance_waits_month_end", deferred.reasonCode); assertTrue(deferred.canOpenRecord); shot("fixed-month-allowance-awaits-month-end")
        click("payroll-deferred-open-${deferred.statementId}", "payroll-detail"); assertEquals(deferred.statementId, c.state.value!!.quantity!!.id); assertTrue(c.state.value!!.quantity!!.preview.allowances.any { it.unit == "fixed_period" })
        assertEquals("allowance_only", c.state.value!!.quantity!!.preview.mode); tag("payroll-quantity-mode").assertIsDisplayed()
        shot("authorized-deferred-original"); click("payroll-back"); assertEquals(PayrollTab.DEFERRED, c.state.value!!.tab)
        open(main); tab(PayrollTab.LINES); assertTrue(c.state.value!!.lines!!.items.any { it.category == "allowance" && it.amountCents > 0 }); shot("month-end-allowance-adopted")
        finish()
    }
    @Test fun employeeListCrossesPageBoundaryAndExactCrossMonthHistoryKeepsItsRange() {
        assumeTrue(qa.args.getString("phase") == "paging"); start(); val p = input("paging"); setMonth(p.v("period"))
        assertTrue(c.state.value!!.records!!.total >= p.getValue("minimumRows").jsonPrimitive.int)
        val first = c.state.value!!.records!!.items.map { it.id }; assertEquals(20, first.size)
        click("payroll-list-next", "payroll-list"); assertEquals(2, c.state.value!!.records!!.page); assertTrue(c.state.value!!.records!!.items.isNotEmpty()); assertTrue(c.state.value!!.records!!.items.none { it.id in first }); shot("employee-real-page-two")
        val row = c.state.value!!.records!!.items.first(); click("payroll-open-${row.id}", "payroll-list"); assertEquals(row.id, c.state.value!!.detail!!.id)
        open(input("cross")); val range = c.state.value!!.detail!!.windowPeriod!!
        assertEquals(input("cross").v("startOn"), range.startOn); assertEquals(input("cross").v("endOn"), range.endOn); assertEquals(input("cross").getValue("naturalMonths").jsonArray.map { it.jsonPrimitive.content }, range.naturalMonths)
        shot("precise-cross-month-history")
        finish()
    }
    @Test fun publishedOldMonthlyAndVoidHistoryKeepOriginalMeaningAndHiddenRowsStayHidden() {
        assumeTrue(qa.args.getString("phase") == "history"); start(); open(input("legacy")); val legacy = c.state.value!!.detail!!
        assertEquals("legacy_month", legacy.windowPeriod!!.kind); assertNull(legacy.windowPeriod.windowId); assertNull(legacy.windowPeriod.scheduledPayOn); assertNull(legacy.publication); assertNull(legacy.publishedAt)
        tab(PayrollTab.LINES); assertTrue(c.state.value!!.lines!!.items.all { it.quantity == null && it.rate == null && it.windowRounding == null }); shot("legacy-month-without-invented-window")
        open(input("oldMonth")); assertEquals("source_month", c.state.value!!.detail!!.windowPeriod!!.kind); shot("original-source-month-still-readable")
        open(input("void")); val void = c.state.value!!.detail!!; assertEquals("void", void.status); assertEquals("not_payable", void.currentPayment.status); assertFalse(void.publication!!.canAcknowledge); tag("payroll-ack").assertDoesNotExist(); shot("published-void-frozen-net-not-payable")
        cases.getValue("hiddenIds").jsonArray.forEach { hidden -> val failure = runCatching { runBlocking { qa.api().payrollWindowsDetail(value("companyId"), "mine", hidden.jsonPrimitive.content) } }.exceptionOrNull(); assertTrue(failure is ApiException && failure.status in setOf(403,404)) }
        finish()
    }
    @Test fun compactDetailsKeepAmountsVisibleAndExpandEvidenceOnNarrowLargeText() {
        assumeTrue(qa.args.getString("phase") == "density"); start(); open(input("firstHalf")); tab(PayrollTab.LINES)
        val configuration = compose.activity.resources.configuration
        assertTrue("Use an actually narrow emulator viewport", configuration.screenWidthDp <= 360)
        assertTrue("Use the configured large-font setting", configuration.fontScale >= 1.29f)
        val line = c.state.value!!.lines!!.items.single { it.category == "monthly_salary" }
        val disclosure = "payroll-disclosure-line-${line.id}"
        tag("payroll-detail").performScrollToNode(hasTestTag("payroll-line-label-${line.id}")); tag("payroll-line-label-${line.id}").assertIsDisplayed(); tag("payroll-line-quantity-${line.id}").assertIsDisplayed()
        tag("payroll-detail").performScrollToNode(hasTestTag(disclosure)); tag(disclosure).assert(SemanticsMatcher.expectValue(SemanticsProperties.StateDescription, if(language()=="zh") "已收起" else "Collapsed")); shot("narrow-large-text-default-compact")
        click(disclosure); tag(disclosure).assert(SemanticsMatcher.expectValue(SemanticsProperties.StateDescription, if(language()=="zh") "已展开" else "Expanded"))
        tag("payroll-detail").performScrollToNode(hasText(if(language()=="zh") "来源日期" else "Source dates")); shot("expanded-complete-calculation-evidence")
        click("payroll-refresh"); tag("payroll-detail").performScrollToNode(hasTestTag(disclosure)); tag(disclosure).assert(SemanticsMatcher.expectValue(SemanticsProperties.StateDescription, if(language()=="zh") "已收起" else "Collapsed"))
        tab(PayrollTab.PROVENANCE); val source = c.state.value!!.provenances!!.items.single { it.id == input("firstHalf").v("provenanceId") }
        click("payroll-disclosure-provenance-${source.id}", "payroll-detail"); shot("whole-day-evidence-expanded")
        click("payroll-provenance-${source.id}", "payroll-detail"); assertTrue(c.state.value!!.slices!!.items.any { !it.includedInPeriod }); shot("outside-window-slice-not-charged")
        finish()
    }
    private fun acknowledgeCase(kind: String) {
        val row = phaseCase(kind); open(row); val pub = c.state.value!!.detail!!.publication!!
        assertEquals(row.v("publicationId"), pub.id); assertEquals(row.getValue("contentVersion").jsonPrimitive.int, pub.contentVersion); assertNull(pub.acknowledgement)
        click("payroll-ack", "payroll-detail"); tag("payroll-ack-confirm").assertIsDisplayed().performClick()
    }
    @Test fun explicitReadAcknowledgementStillUsesFixedPublicationContentVersion() {
        assumeTrue(qa.args.getString("phase") == "ack"); start(); acknowledgeCase("ack"); idle()
        val d = c.state.value!!.detail!!; assertEquals("read_only", d.publication!!.acknowledgement!!.meaning); assertNull(c.state.value!!.pending)
        val actual = runBlocking { qa.api().payrollWindowsDetail(value("companyId"), "mine", d.id) }; assertEquals(d.publication.acknowledgement, actual.publication!!.acknowledgement); shot("explicit-read-version-confirmed"); finish()
    }
    @Test fun lostResponseKeepsOriginalEncryptedPublicationRequest() {
        assumeTrue(qa.args.getString("phase") == "lose"); start(); acknowledgeCase("recovery"); idle(true)
        val pending = c.state.value!!.pending!!; assertNotNull(c.state.value!!.error); assertNull(c.state.value!!.detail); assertEquals(pending, EncryptedPayrollJournal(compose.activity).read(pending.identity))
        val body = buildJsonObject { put("companyId", pending.identity.companyId); put("action", "acknowledge"); put("data", pending.payload()) }
        File(compose.activity.getExternalFilesDir(null), "qa-m3b1-recovery-proof.json").writeText(buildJsonObject { put("requestKeyHash", hash(pending.requestKey)); put("forwardedBodyHash", hash(body.toString())); put("publicationIdHash", hash(pending.publicationId)); put("publicationVersion", pending.publicationVersion) }.toString())
        shot("unknown-ack-unchanged-key-preserved")
    }
    @Test fun restartedOriginalAcknowledgementResolvesReceiptEvenAfterWithdrawal() {
        assumeTrue(qa.args.getString("phase") == "recover"); start()
        val pending = c.state.value!!.pending!!; val proof = payrollJson.parseToJsonElement(File(compose.activity.getExternalFilesDir(null), "qa-m3b1-recovery-proof.json").readText()).jsonObject
        assertEquals(proof.v("requestKeyHash"), hash(pending.requestKey)); assertEquals(proof.v("publicationIdHash"), hash(pending.publicationId))
        val visible = phaseCase("recovery")["expectedVisibleAfterRecovery"]?.jsonPrimitive?.booleanOrNull ?: true
        click("payroll-recover", allowError = !visible); assertNull(c.state.value!!.pending); assertEquals("payroll_ack_committed", c.state.value!!.message); assertNull(EncryptedPayrollJournal(compose.activity).read(pending.identity))
        if(visible) assertNotNull(c.state.value!!.detail!!.publication!!.acknowledgement) else { assertNull(c.state.value!!.detail); assertEquals("payroll_unavailable", c.state.value!!.error) }
        val receipt = runBlocking { qa.api().payrollWindowsReceipt(value("companyId"), pending.requestKey) }; receipt.validateAcknowledgement(pending.payrollId)
        File(compose.activity.getExternalFilesDir(null), "qa-m3b1-recovery-proof.json").writeText(JsonObject(proof + mapOf("recovered" to JsonPrimitive(true), "targetIdHash" to JsonPrimitive(hash(receipt.id)), "detailVisible" to JsonPrimitive(visible))).toString()); shot("restart-original-receipt-confirmed"); finish()
    }
    @Test fun trueNetworkLossClearsWindowMoneyAndRestoresExactRecord() {
        assumeTrue(qa.args.getString("phase") == "network"); start(); open(input("main")); tab(PayrollTab.ROUNDING)
        val marker = File(compose.activity.getExternalFilesDir(null), "qa-m3b1-network-stage.txt"); marker.writeText("ready"); waitMarker(marker,"offline"); click("payroll-refresh", allowError=true)
        assertNull(c.state.value!!.detail); assertNull(c.state.value!!.roundingAllocations); assertNull(c.state.value!!.records); assertNotNull(c.state.value!!.error); shot("tcp-loss-sensitive-window-cleared")
        marker.writeText("failed"); waitMarker(marker,"online"); click("payroll-refresh"); assertEquals(input("main").v("payrollId"), c.state.value!!.detail!!.id); assertNotNull(c.state.value!!.roundingAllocations); shot("tcp-restored-exact-window"); marker.writeText("passed"); finish()
    }
    @Test fun membershipRevocationClearsWindowAndDeferredSourceThenRestoreWorks() {
        assumeTrue(qa.args.getString("phase") == "revoke"); start(); open(input("firstHalf")); tab(PayrollTab.DEFERRED)
        val marker = File(compose.activity.getExternalFilesDir(null), "qa-m3b1-revoke-stage.txt"); marker.writeText("ready"); waitMarker(marker,"revoked"); click("payroll-refresh", allowError=true)
        assertNull(c.state.value!!.detail); assertNull(c.state.value!!.deferredAllowances); assertNull(c.state.value!!.configuration); assertNull(c.state.value!!.pending); assertEquals("payroll_unavailable",c.state.value!!.error); shot("revoke-clears-window-and-source")
        marker.writeText("failed"); waitMarker(marker,"restored"); click("payroll-refresh"); assertEquals(input("firstHalf").v("payrollId"),c.state.value!!.detail!!.id); shot("same-person-access-restored"); marker.writeText("passed"); finish()
    }
    @Test fun financeSeesCompleteRoundingThroughExistingReadScopeOnly() {
        assumeTrue(qa.args.getString("phase") == "management"); start("finance"); open(input("main")); assertEquals("management",c.state.value!!.scope); tag("payroll-ack").assertDoesNotExist()
        tab(PayrollTab.LINES); val line = c.state.value!!.lines!!.items.single { it.id == input("main").v("roundingLineId") }; assertEquals("complete",line.windowRounding!!.disclosure); assertNotNull(line.windowRounding.prior); assertNotNull(line.windowRounding.cumulative)
        click("payroll-disclosure-rounding-line-${line.id}","payroll-detail"); shot("finance-complete-month-component-evidence")
        tab(PayrollTab.PAYMENTS); assertNotNull(c.state.value!!.payments); shot("finance-existing-payment-read-scope"); finish()
    }
}

