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

/** Runs only against explicit isolated HTTP-created fixtures; no mock responses or embedded users. */
@RunWith(AndroidJUnit4::class)
class LivePayrollAdjustmentsQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private val c get() = model.adjustmentController
    private val cases by lazy { payrollJson.parseToJsonElement(File(compose.activity.getExternalFilesDir(null), "qa-m3b2-cases.json").readText()).jsonObject }
    private fun JsonObject.v(key: String) = getValue(key).jsonPrimitive.content
    private fun value(key: String) = cases.v(key)
    private fun input(key: String) = cases.getValue(key).jsonObject
    private fun language() = if(Locale.getDefault().language == "zh") "zh" else "en"
    private fun phaseCase(key: String) = input(key).getValue(language()).jsonObject
    private fun tag(value: String) = compose.onNodeWithTag(value)
    private fun idle(allowError: Boolean = false) {
        compose.waitUntil(100_000) { !model.state.value.loading && !model.state.value.busy && c.state.value?.loading != true && model.payrollController.state.value?.loading != true }
        if(!allowError) { assertNull(model.state.value.error); assertNull(c.state.value?.error); assertNull(model.payrollController.state.value?.error) }
    }
    private fun shot(name: String) = qa.screenshot("m3b2-${qa.arg("phase")}-${language()}-${qa.arg("attempt")}-$name")
    private fun click(key: String, list: String? = null, allowError: Boolean = false) {
        if(list != null) tag(list).performScrollToNode(hasTestTag(key))
        tag(key).assertIsDisplayed().performClick(); idle(allowError)
    }
    private fun tab(value: AdjustmentTab) { tag("adjustment-tab-${value.name.lowercase()}").performScrollTo().performClick(); idle() }
    private fun setMonth(month: String) {
        if(c.state.value!!.view != AdjustmentView.LIST) click("adjustment-back")
        if(c.state.value!!.month != month) {
            val selector = hasText(c.state.value!!.month) and hasClickAction()
            tag("adjustment-list").performScrollToNode(selector); compose.onNode(selector).performClick(); qa.selectDate(YearMonth.parse(month).atDay(1)); idle()
        }
    }
    private fun open(row: JsonObject) {
        setMonth(row.v("postingMonth")); var attempts = 0
        while(c.state.value!!.records!!.items.none { it.id == row.v("caseId") } && attempts++ < 30 && c.state.value!!.records!!.page * 20 < c.state.value!!.records!!.total) click("adjustment-list-next", "adjustment-list")
        assertTrue(c.state.value!!.records!!.items.any { it.id == row.v("caseId") }); click("adjustment-open-${row.v("caseId")}", "adjustment-list"); assertEquals(row.v("caseId"), c.state.value!!.detail!!.id)
    }
    private fun start(role: String = "employee") {
        assumeTrue(qa.args.getString("payrollAdjustments") == "true")
        assertEquals("seeded-by-real-http", value("status")); assertEquals(qa.arg("companyId"), value("companyId")); assertEquals(qa.args.getString("expectedVersion") ?: "0.14.0", BuildConfig.VERSION_NAME)
        idle(true)
        if(model.state.value.boot != null && model.state.value.boot!!.user.email != qa.arg("${role}Email")) qa.logout()
        if(model.state.value.boot == null) {
            Thread.sleep(11_000); qa.node(R.string.server_address).performTextReplacement(qa.arg("server")); qa.node(R.string.email).performTextReplacement(qa.arg("${role}Email")); qa.node(R.string.password).performTextReplacement(qa.arg("password")); qa.node(R.string.password).performImeAction(); qa.waitFor(R.string.home); idle()
        }
        val boot = model.state.value.boot!!
        if(boot.company!!.id != value("companyId")) {
            compose.onNodeWithText(boot.company.name).performClick(); compose.onNodeWithText(boot.companies.single { it.id == value("companyId") }.name).performScrollTo().performClick()
            compose.waitUntil(100_000) { model.state.value.boot?.company?.id == value("companyId") && !model.state.value.busy }; idle()
        }
        qa.nav("home"); tag("home-list").performScrollToNode(hasText(qa.text(R.string.view_payroll))); qa.node(R.string.view_payroll).performClick(); idle()
        click("payroll-adjustments", "payroll-list")
    }
    private fun finish() { qa.nav("home"); qa.logout() }
    private fun hash(value: String) = MessageDigest.getInstance("SHA-256").digest(value.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }
    private fun waitMarker(file: File, expected: String) { val until = System.currentTimeMillis() + 120_000; while(file.readText().trim() != expected && System.currentTimeMillis() < until) Thread.sleep(100); assertEquals(expected, file.readText().trim()) }

    @Test fun positiveNegativeZeroAndUnavailableSettlementKeepFrozenFactsSeparate() {
        assumeTrue(qa.args.getString("phase") == "reads"); start()
        for(kind in listOf("positive", "negative", "zero")) {
            val row = input(kind); open(row); val d = c.state.value!!.detail!!
            assertEquals(row.v("direction"), d.effect.direction); assertEquals(row.getValue("amountCents").jsonPrimitive.long, d.effect.amountCents)
            assertNull(d.intent); assertNull(d.managementReason); assertNull(d.payablePayroll); assertEquals("", d.sourceFingerprint); assertEquals("", d.intentFingerprint)
            assertEquals(row.v("settlementAvailability"), d.currentSettlement.availability)
            shot("$kind-frozen-effect-and-current-state")
        }
        open(input("unavailable")); val hidden = c.state.value!!.detail!!
        assertEquals("unavailable", hidden.currentSettlement.availability); assertNull(hidden.currentSettlement.payableCents); assertNull(hidden.currentSettlement.recoverableCents); assertNull(hidden.currentSettlement.version)
        tag("adjustment-detail").performScrollToNode(hasTestTag("adjustment-settlement-unavailable")); tag("adjustment-settlement-unavailable").assertIsDisplayed(); shot("generic-unavailable-without-hidden-metadata")
        open(input("positive")); tab(AdjustmentTab.LINES)
        assertTrue(c.state.value!!.lines!!.items.isNotEmpty()); c.state.value!!.lines!!.items.forEach { assertNull(it.beforeCents); assertNull(it.targetCents) }; shot("employee-only-current-lines")
        tab(AdjustmentTab.SOURCES); assertTrue(c.state.value!!.sources!!.items.isNotEmpty()); shot("immutable-original-source-quantities")
        tag("adjustment-tab-cash_returns").assertDoesNotExist(); finish()
    }
    @Test fun realServerPaginationAndOriginalPayrollPermissionAreIndependent() {
        assumeTrue(qa.args.getString("phase") == "paging"); start(); val p = input("paging"); setMonth(p.v("postingMonth"))
        assertTrue(c.state.value!!.records!!.total >= p.getValue("minimumRows").jsonPrimitive.int); val first = c.state.value!!.records!!.items.map { it.id }; assertEquals(20, first.size)
        click("adjustment-list-next", "adjustment-list"); assertEquals(2, c.state.value!!.records!!.page); assertTrue(c.state.value!!.records!!.items.none { it.id in first }); shot("actual-page-two")
        open(input("positive")); click("adjustment-original", "adjustment-detail")
        assertEquals(AdjustmentView.ORIGINAL, c.state.value!!.view); val original = model.payrollController.state.value!!.detail!!
        assertEquals(input("positive").v("originalPayrollId"), original.id); assertEquals(input("positive").getValue("originalNetCents").jsonPrimitive.long, original.totals.netCents); shot("original-payroll-frozen-net")
        click("payroll-back-adjustment"); assertEquals(input("positive").v("caseId"), c.state.value!!.detail!!.id)
        open(input("originalHidden")); assertNull(c.state.value!!.detail!!.originalPayroll); tag("adjustment-original").assertDoesNotExist(); shot("hidden-original-does-not-block-published-adjustment")
        finish()
    }
    @Test fun narrowLargeFontDetailsKeepExactAmountsAndExpandableEvidence() {
        assumeTrue(qa.args.getString("phase") == "density"); start(); open(input("positive")); tab(AdjustmentTab.LINES)
        val configuration = compose.activity.resources.configuration; assertTrue(configuration.screenWidthDp <= 360); assertTrue(configuration.fontScale >= 1.29f)
        val line = c.state.value!!.lines!!.items.first(); tag("adjustment-detail").performScrollToNode(hasTestTag("adjustment-line-label-${line.id}")); tag("adjustment-line-label-${line.id}").assertIsDisplayed(); shot("narrow-current-line-and-rate")
        click("adjustment-line-evidence-${line.id}", "adjustment-detail")
        assertEquals(2, line.rateSegments.size)
        for ((index, segment) in line.rateSegments.withIndex()) {
            assertEquals(15, segment.actualDates.size); assertEquals("1/2", segment.quantity.exact())
            assertEquals(if(index == 0) 100000L else 140000L, segment.rate.minorUnits)
            val dates = segment.actualDates.joinToString(", ")
            tag("adjustment-detail").performScrollToNode(hasText(dates)); compose.onNodeWithText(dates).assertIsDisplayed(); shot("expanded-effective-date-segment-${index + 1}")
            val rateText = "SGD " + if(index == 0) "1000.00" else "1400.00"
            compose.onAllNodes(hasText(rateText, substring = true)).onLast().performScrollTo().assertIsDisplayed(); shot("expanded-exact-rate-segment-${index + 1}")
        }
        finish()
    }
    private fun acknowledgeCase(kind: String) {
        val row = phaseCase(kind); open(row); val pub = c.state.value!!.detail!!.publication!!
        assertEquals(row.v("publicationId"), pub.id); assertEquals(row.v("contentVersion"), pub.contentVersion); assertNull(pub.acknowledgement)
        click("adjustment-ack", "adjustment-detail"); tag("adjustment-ack-confirm").assertIsDisplayed().performClick()
    }
    @Test fun deliberateAcknowledgementBindsExactPublishedContentWithoutConsent() {
        assumeTrue(qa.args.getString("phase") == "ack"); start(); acknowledgeCase("ack"); idle()
        val d = c.state.value!!.detail!!; assertEquals("read_only", d.publication!!.acknowledgement!!.meaning); assertNull(c.state.value!!.pending)
        val actual = runBlocking { qa.api().adjustmentDetail(value("companyId"), "mine", d.id) }; assertEquals(d.publication.acknowledgement, actual.publication!!.acknowledgement); shot("explicit-read-only-confirmed"); finish()
    }
    @Test fun realLostResponseRetainsOriginalEncryptedRequest() {
        assumeTrue(qa.args.getString("phase") == "lose"); start(); acknowledgeCase("recovery"); idle(true)
        val pending = c.state.value!!.pending!!; assertNotNull(c.state.value!!.error); assertNull(c.state.value!!.detail); assertEquals(pending, EncryptedAdjustmentJournal(compose.activity).read(pending.identity))
        val body = buildJsonObject { put("companyId", pending.identity.companyId); put("action", "acknowledge"); put("data", pending.payload()) }
        File(compose.activity.getExternalFilesDir(null), "qa-m3b2-recovery-proof.json").writeText(buildJsonObject { put("requestKeyHash", hash(pending.requestKey)); put("forwardedBodyHash", hash(body.toString())); put("publicationIdHash", hash(pending.publicationId)); put("contentVersionHash", hash(pending.contentVersion)) }.toString())
        shot("unknown-result-retains-fixed-envelope")
    }
    @Test fun processRestartResolvesReceiptAndWithdrawnContentStaysHidden() {
        assumeTrue(qa.args.getString("phase") == "recover"); start()
        val pending = c.state.value!!.pending!!; val proof = payrollJson.parseToJsonElement(File(compose.activity.getExternalFilesDir(null), "qa-m3b2-recovery-proof.json").readText()).jsonObject
        assertEquals(proof.v("requestKeyHash"), hash(pending.requestKey)); assertEquals(proof.v("publicationIdHash"), hash(pending.publicationId)); assertEquals(proof.v("contentVersionHash"), hash(pending.contentVersion))
        val visible = phaseCase("recovery")["expectedVisibleAfterRecovery"]?.jsonPrimitive?.booleanOrNull ?: true
        click("adjustment-recover", allowError = !visible); assertNull(c.state.value!!.pending); assertNull(EncryptedAdjustmentJournal(compose.activity).read(pending.identity)); assertEquals("payroll_ack_committed", c.state.value!!.message)
        if(visible) assertNotNull(c.state.value!!.detail!!.publication!!.acknowledgement) else { assertNull(c.state.value!!.detail); assertEquals("payroll_unavailable", c.state.value!!.error) }
        val receipt = runBlocking { qa.api().adjustmentReceipt(value("companyId"), pending.requestKey) }; receipt.validateAcknowledgement(pending.caseId)
        val body = buildJsonObject { put("companyId", pending.identity.companyId); put("action", "acknowledge"); put("data", pending.payload()) }
        File(compose.activity.getExternalFilesDir(null), "qa-m3b2-recovery-proof.json").writeText(buildJsonObject { proof.forEach { (key, v) -> put(key, v) }; put("recovered", true); put("forwardedBodyHash", hash(body.toString())); put("targetIdHash", hash(receipt.id)) }.toString())
        shot("same-original-receipt-after-restart"); finish()
    }
    @Test fun old013UnknownPayrollAcknowledgementRecoversUnchangedAfterUpgrade() {
        assumeTrue(qa.args.getString("phase") == "legacy_recover"); start()
        val a = c.state.value!!; click("adjustment-back"); idle()
        val old = model.payrollController; val pending = old.state.value!!.pending!!
        val proofFile = File(compose.activity.getExternalFilesDir(null), "qa-m3b1-recovery-proof.json")
        val proof = payrollJson.parseToJsonElement(proofFile.readText()).jsonObject
        assertEquals(proof.v("requestKeyHash"), hash(pending.requestKey)); assertEquals(proof.v("publicationIdHash"), hash(pending.publicationId))
        val body = buildJsonObject { put("companyId", pending.identity.companyId); put("action", "acknowledge"); put("data", pending.payload()) }
        assertEquals(proof.v("forwardedBodyHash"), hash(body.toString()))
        click("payroll-recover"); val d = old.state.value!!.detail!!; assertEquals(input("legacyAck").v("payrollId"), d.id)
        assertNull(old.state.value!!.pending); assertNull(EncryptedPayrollJournal(compose.activity).read(pending.identity)); assertEquals("read_only", d.publication!!.acknowledgement!!.meaning)
        assertEquals("adjustments_v3", d.settlementRepresentation); assertNotNull(d.adjustmentSettlement)
        // Synthetic fixture only: retain this exact key in target-app private QA storage for
        // a later read-only candidate-service receipt check. Never included in public proof.
        File(compose.activity.filesDir, "qa-m3b2-original-receipt.json").writeText(buildJsonObject {
            put("identityScope", pending.identity.scope); put("requestKey", pending.requestKey)
            put("payrollId", pending.payrollId); put("ackId", d.publication.acknowledgement!!.id)
            put("forwardedBodyHash", hash(body.toString()))
        }.toString())
        assertNull(EncryptedAdjustmentJournal(compose.activity).read(a.identity)); shot("original013-ack-recovered-on014-without-envelope-change")
        File(compose.activity.getExternalFilesDir(null), "qa-m3b2-legacy-recovery-proof.json").writeText(buildJsonObject { put("requestKeyHash", hash(pending.requestKey)); put("forwardedBodyHash", hash(body.toString())); put("publicationIdHash", hash(pending.publicationId)); put("recovered", true); put("targetIdHash", hash(d.publication.acknowledgement!!.id)) }.toString())
        finish()
    }
    @Test fun originalReceiptIsStableAfterServiceUpgrade() {
        assumeTrue(qa.args.getString("phase") == "legacy_receipt"); start()
        val identity = c.state.value!!.identity
        val proof = payrollJson.parseToJsonElement(File(compose.activity.filesDir, "qa-m3b2-original-receipt.json").readText()).jsonObject
        assertEquals(identity.scope, proof.v("identityScope")); assertEquals(input("legacyAck").v("payrollId"), proof.v("payrollId"))
        val receipt = runBlocking { qa.api().payrollWindowsReceipt(value("companyId"), proof.v("requestKey")) }
        receipt.validateAcknowledgement(proof.v("payrollId")); assertEquals(proof.v("ackId"), receipt.id)
        click("adjustment-back"); val original = model.payrollController
        assertNull(original.state.value!!.pending); assertNull(EncryptedPayrollJournal(compose.activity).read(identity))
        click("payroll-open-${proof.v("payrollId")}", "payroll-list")
        val d = original.state.value!!.detail!!; assertEquals("adjustments_v3", d.settlementRepresentation)
        assertEquals(receipt.id, d.publication!!.acknowledgement!!.id); assertEquals("available", d.adjustmentSettlement!!.availability); assertEquals(10000L, d.adjustmentSettlement!!.payableCents)
        shot("original-published-payroll-after-stable-receipt-readback")
        File(compose.activity.getExternalFilesDir(null), "qa-m3b2-original-receipt-proof.json").writeText(buildJsonObject {
            put("requestKeyHash", hash(proof.v("requestKey"))); put("forwardedBodyHash", proof.v("forwardedBodyHash")); put("targetIdHash", hash(receipt.id)); put("readback", true)
        }.toString())
        finish()
    }
    @Test fun actualConnectionLossClearsAmountsThenExactReadRecovers() {
        assumeTrue(qa.args.getString("phase") == "network"); start(); open(input("positive")); assertNotNull(c.state.value!!.detail)
        val marker = File(compose.activity.getExternalFilesDir(null), "qa-m3b2-network.txt"); marker.writeText("ready"); waitMarker(marker, "offline")
        click("adjustment-refresh", allowError = true); assertNull(c.state.value!!.detail); assertNotNull(c.state.value!!.error); shot("actual-offline-financial-details-cleared")
        marker.writeText("observed"); waitMarker(marker, "online"); click("adjustment-refresh"); assertEquals(input("positive").v("caseId"), c.state.value!!.detail!!.id); shot("same-exact-case-restored"); finish()
    }
    @Test fun revokedMembershipHidesFinancialStateAndRestoredMemberRereads() {
        assumeTrue(qa.args.getString("phase") == "revoke"); start(); open(input("positive"))
        val marker = File(compose.activity.getExternalFilesDir(null), "qa-m3b2-revoke.txt"); marker.writeText("ready"); waitMarker(marker, "revoked")
        click("adjustment-refresh", allowError = true); assertNull(c.state.value!!.detail); assertNull(c.state.value!!.configuration); assertEquals("payroll_unavailable", c.state.value!!.error); shot("revoked-membership-no-financial-details")
        marker.writeText("observed"); waitMarker(marker, "restored"); click("adjustment-refresh"); assertEquals(input("positive").v("caseId"), c.state.value!!.detail!!.id); shot("restored-membership-exact-case"); finish()
    }
    @Test fun authorizedFinanceReadsValuationAndActualReturnsWithoutMobileWrites() {
        assumeTrue(qa.args.getString("phase") == "management"); start("finance"); assertEquals("management", c.state.value!!.scope); open(input("cashReturn"))
        assertNotNull(c.state.value!!.detail!!.intent); tab(AdjustmentTab.LINES); c.state.value!!.lines!!.items.forEach { assertNotNull(it.beforeCents); assertNotNull(it.targetCents) }; shot("finance-valuation-read-only")
        tab(AdjustmentTab.CASH_RETURNS); assertTrue(c.state.value!!.cashReturns!!.items.any { it.kind == "cash_return" }); assertTrue(c.state.value!!.cashReturns!!.items.any { it.kind == "cash_return_reversal" }); shot("actual-return-and-reversal-read-only")
        tab(AdjustmentTab.SUMMARY); tag("adjustment-ack").assertDoesNotExist()
        open(input("positive")); click("adjustment-payable", "adjustment-detail")
        val payable = model.payrollController.state.value!!.detail!!; assertEquals("adjustment_payable", payable.windowPeriod!!.kind); assertEquals("adjustments_v3", payable.settlementRepresentation); assertEquals(20000L, payable.totals.netCents); assertEquals(10000L, payable.currentPayment.availableToPayCents)
        shot("finance-original-payable-and-current-remaining-distinguished")
        tag("payroll-detail").performScrollToNode(hasText("SGD 100.00")); compose.onAllNodesWithText("SGD 100.00").onFirst().assertIsDisplayed(); shot("finance-current-available-to-pay")
        click("payroll-back-adjustment"); finish()
    }
}
