package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.data.*
import com.workpasshub.android.data.entitlement.*
import com.workpasshub.android.ui.WorkPassViewModel
import com.workpasshub.android.ui.entitlement.*
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.security.MessageDigest
import java.time.LocalDate
import java.util.Locale

/** Explicit isolated local fixture. Business actions use native UI; API reads only independently verify outcomes. */
@RunWith(AndroidJUnit4::class)
class LiveEntitlementQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private val c get() = model.entitlementController
    private val cases by lazy { entitlementJson.parseToJsonElement(File(compose.activity.getExternalFilesDir(null), "qa-c3d-cases.json").readText()).jsonObject }
    private fun value(key: String) = cases.getValue(key).jsonPrimitive.content
    private fun date(key: String) = cases.getValue("dates").jsonObject.getValue(if (Locale.getDefault().language == "zh") "zh" else "en").jsonObject.getValue(key).jsonPrimitive.content
    private fun tag(key: String) = compose.onNodeWithTag(key)
    private fun idle(allowError: Boolean = false) {
        compose.waitUntil(100_000) { !model.state.value.busy && !model.state.value.loading && c.state.value?.loading != true }
        if (!allowError) { assertNull(model.state.value.error); assertNull(c.state.value?.error) }
    }
    private fun click(key: String, allowError: Boolean = false) { tag("entitlement-screen").performScrollToNode(hasTestTag(key)); tag(key).performScrollTo().performClick(); idle(allowError) }
    private fun leaveClick(key: String) { compose.onNode(hasScrollToIndexAction()).performScrollToNode(hasTestTag(key)); tag(key).performScrollTo().performClick() }
    private fun shot(name: String) = qa.screenshot("c3d-${qa.arg("phase")}-${Locale.getDefault().language}-${qa.arg("attempt")}-$name")
    private fun selectCompany() {
        val boot = model.state.value.boot!!
        if (boot.company!!.id != value("companyId")) {
            compose.onNodeWithText(boot.company.name).performClick()
            compose.onNodeWithText(boot.companies.single { it.id == value("companyId") }.name).performScrollTo().assertIsDisplayed().performClick()
            compose.waitUntil(100_000) { model.state.value.boot?.company?.id == value("companyId") && !model.state.value.busy }; idle()
        }
        assertEquals(value("companyId"), model.state.value.boot!!.company!!.id)
    }
    private fun start(role: String = "employee") {
        assumeTrue(qa.args.getString("entitlements") == "true")
        assertEquals("seeded-by-real-http", value("status")); assertEquals(qa.arg("companyId"), value("companyId")); assertEquals("0.10.0", BuildConfig.VERSION_NAME)
        idle(); compose.runOnIdle { c.clear() }
        if (model.state.value.boot != null && model.state.value.boot!!.user.email != qa.arg("${role}Email")) qa.logout()
        if (model.state.value.boot == null) {
            Thread.sleep(11_000)
            qa.node(R.string.server_address).performTextReplacement(qa.arg("server")); qa.node(R.string.email).performTextReplacement(qa.arg("${role}Email")); qa.node(R.string.password).performTextReplacement(qa.arg("password")); qa.node(R.string.password).performImeAction(); qa.waitFor(R.string.home); idle()
        }
        selectCompany(); qa.nav("home")
    }
    private fun open() {
        qa.nav("home"); val label = et("Entitlements and leave revocations", "权益与请假撤销")
        tag("home-list").performScrollToNode(hasText(label)); compose.onNodeWithText(label).performClick(); idle()
    }
    private fun openAccount(id: String) {
        if (c.state.value?.view != EntitlementView.ACCOUNTS) click("entitlement-accounts")
        var pages = 0
        while (c.state.value!!.accounts.items.none { it.id == id } && pages++ < 20 && c.state.value!!.accounts.page * 20 < c.state.value!!.accounts.total) click("entitlement-next")
        assertTrue(c.state.value!!.accounts.items.any { it.id == id }); click("entitlement-account-$id"); assertEquals(id, c.state.value!!.account!!.id)
    }
    private fun openLot() {
        openAccount(value("dayAccountId")); val id = c.state.value!!.lots.items.first().id; click("entitlement-lot-$id"); assertEquals(id, c.state.value!!.lot!!.lot.id)
    }
    private fun finish() { compose.runOnIdle { c.clear() }; qa.nav("home"); qa.logout() }
    private fun confirm(action: String, reason: String = "Synthetic local QA") {
        click(action); tag("entitlement-action-reason").performTextReplacement(reason); tag("entitlement-action-confirm").performClick(); idle()
    }
    private fun createLeave(kind: String, date: String, lost: Boolean = false): String? {
        compose.runOnIdle { c.clear() }; qa.nav("home"); tag("home-list").performScrollToNode(hasText(qa.text(R.string.leave_new))); qa.node(R.string.leave_new).performClick(); idle()
        tag("leave-policy").performClick(); compose.onNodeWithText(value("${kind}PolicyName")).performScrollTo().performClick(); idle()
        tag("leave-unit-${if (kind == "minute") "hours" else "day"}").performScrollTo().performClick()
        tag("leave-start").performScrollTo().performClick(); qa.selectDate(LocalDate.parse(date)); idle()
        if (kind != "minute") { tag("leave-end").performScrollTo().performClick(); qa.selectDate(LocalDate.parse(date)); idle() }
        qa.node(R.string.leave_reason).performScrollTo().performTextReplacement("Synthetic ${qa.arg("phase")} ${Locale.getDefault().language} leave")
        androidx.test.espresso.Espresso.closeSoftKeyboard(); compose.waitForIdle()
        assertEquals(value("${kind}PolicyId"), model.state.value.leaveDraft!!.policyId)
        assertEquals(date, model.state.value.leaveDraft!!.startOn); assertEquals(date, model.state.value.leaveDraft!!.endOn)
        tag("leave-preview").performScrollTo().assertIsEnabled().assertIsDisplayed().performClick()
        try { compose.waitUntil(100_000) { model.state.value.leavePreview != null || model.state.value.error != null } }
        catch (error: Throwable) { shot("$kind-preview-missing-diagnostic"); throw error }
        idle(); assertNotNull("Managed preview must be populated after the real response", model.state.value.leavePreview)
        val preview = model.state.value.leavePreview!!; assertNotNull("Entitlement policy preview must contain typed funding", preview.funding)
        val funding = preview.funding!!; funding.validate(preview.durationMinutes)
        assertTrue(preview.canSubmit); assertEquals(if (kind == "minute") "minute" else "day", funding.unit)
        if (kind == "day") { assertEquals(2L, funding.requiredTicks); cases["dayCoverageMinutes"]?.let { assertEquals(it.jsonPrimitive.int, funding.coverageMinutes) } }
        else assertEquals(funding.coverageMinutes.toLong(), funding.requiredTicks)
        tag("leave-funding").performScrollTo(); shot("$kind-preview-units-separate")
        tag("leave-submit").performScrollTo().performClick(); idle(lost)
        if (lost) {
            assertNotNull(c.state.value!!.pending); assertNotNull(c.state.value!!.error); assertNull(c.state.value!!.leave)
            val pending = c.state.value!!.pending!!
            val body = buildJsonObject { put("companyId", pending.identity.companyId); put("action", pending.action); put("data", pending.data) }
            File(compose.activity.getExternalFilesDir(null), "qa-c3d-recovery-proof.json").writeText(buildJsonObject {
                put("requestKeyHash", hash(pending.requestKey)); put("forwardedBodyHash", hash(body.toString())); put("fundingFingerprintHash", hash(pending.data.getValue("fundingFingerprint").jsonPrimitive.content))
            }.toString())
            shot("unknown-original-request-retained"); return null
        }
        val row = c.state.value!!.leave!!; assertEquals("pending", row.status); row.funding!!.validate(row.durationMinutes, true)
        assertEquals(funding.requiredTicks, row.funding!!.requiredTicks); assertTrue(row.funding!!.allocations.all { it.lotId != null && it.pendingAccrualPeriod == null })
        shot("$kind-submitted-frozen-funding"); return row.id
    }
    private fun findLeave(id: String, review: Boolean) {
        compose.runOnIdle { c.clear() }; qa.nav("home")
        if (review) { tag("home-list").performScrollToNode(hasText(qa.text(R.string.leave_review))); qa.node(R.string.leave_review).performClick() }
        else qa.nav("leave")
        idle(); var attempts = 0
        while (model.state.value.leavePage.items.none { it.id == id } && attempts++ < 20 && model.state.value.leavePage.items.size < model.state.value.leavePage.total) { qa.node(R.string.load_more).performScrollTo().performClick(); idle() }
        assertTrue(model.state.value.leavePage.items.any { it.id == id })
    }
    private fun approveOriginal(id: String) {
        start("hr"); findLeave(id, true)
        val row = model.state.value.leavePage.items.single { it.id == id }; assertTrue(row.canReview)
        leaveClick("leave-approve-$id"); qa.node(R.string.leave_review_reason).performTextReplacement("Synthetic HR coverage confirmed"); qa.node(R.string.confirm).performClick(); idle()
        val readback = runBlocking { qa.api().conflictLeave(value("companyId"), "review", id) }!!
        assertEquals("approved", readback.status); shot("original-leave-approved-native"); qa.logout()
    }
    private fun openRevocation(id: String, review: Boolean) {
        click(if (review) "entitlement-revocations-review" else "entitlement-revocations-mine")
        var pages = 0
        while (c.state.value!!.revocations.items.none { it.id == id } && pages++ < 20 && c.state.value!!.revocations.page * 20 < c.state.value!!.revocations.total) click("entitlement-next")
        assertTrue(c.state.value!!.revocations.items.any { it.id == id }); click("entitlement-revocation-$id")
    }
    private fun waitMarker(file: File, stage: String) {
        val limit = System.currentTimeMillis() + 120_000
        while (file.readText().trim() != stage && System.currentTimeMillis() < limit) Thread.sleep(100)
        assertEquals(stage, file.readText().trim())
    }
    private fun hash(value: String) = MessageDigest.getInstance("SHA-256").digest(value.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }

    @Test fun ownTypedAccountsLedgerPaginationAndFrozenCycles() {
        assumeTrue(qa.args.getString("phase") == "reads"); start(); open(); openAccount(value("dayAccountId")); assertEquals("day", c.state.value!!.account!!.unit); shot("day-account-typed")
        click("entitlement-tab-ledger"); assertTrue(c.state.value!!.events.total >= cases.getValue("minimumLedgerRows").jsonPrimitive.int)
        if (c.state.value!!.events.total > 20) { click("entitlement-next"); assertEquals(2, c.state.value!!.events.page); tag("entitlement-screen").performScrollToNode(hasTestTag("entitlement-pagination")); shot("ledger-second-page"); click("entitlement-previous") }
        click("entitlement-tab-cycles")
        val cycle = c.state.value!!.cycles.items.single { it.year == cases.getValue("expectedCycleYear").jsonPrimitive.int }
        assertEquals("open", cycle.status); assertTrue(cycle.policyRevision > 0)
        assertEquals(5000, cycle.carryRule.ratioBasisPoints); assertEquals(4L, cycle.carryRule.capTicks); assertEquals(6, cycle.carryRule.validMonths); assertEquals(1, cycle.carryRule.maxGenerations)
        assertNull(cycle.carriedTicks); tag("entitlement-screen").performScrollToNode(hasText(et("Maximum carry generations", "最大结转代数"))); shot("frozen-annual-cycle-recorded-rule")
        click("entitlement-tab-lots"); val lot = c.state.value!!.lots.items.first(); click("entitlement-lot-${lot.id}"); assertNull(c.state.value!!.lot!!.lot.managementReason); assertNull(c.state.value!!.lot!!.applicabilityBasis); shot("exact-lot-minimal-source")
        click("entitlement-accounts"); openAccount(value("minuteAccountId")); assertEquals("minute", c.state.value!!.account!!.unit); shot("minute-account-separate")
        finish()
    }
    @Test fun dayFundingApprovalWithdrawalAndWholeRevocationReview() {
        assumeTrue(qa.args.getString("phase") in listOf("day-flow", "resume-day")); start()
        val before = runBlocking { qa.api().entitlementAccount(value("companyId"), value("dayAccountId")) }
        val resuming = qa.arg("phase") == "resume-day"
        val id = if (resuming) cases.getValue("resumeLeaveIds").jsonObject.getValue(Locale.getDefault().language).jsonPrimitive.content else createLeave("day", date("day"))!!
        if (!resuming) {
            val reserved = runBlocking { qa.api().entitlementAccount(value("companyId"), before.id) }; assertEquals(before.reservedTicks + 2, reserved.reservedTicks)
            compose.runOnIdle { c.clear() }; qa.logout(); approveOriginal(id); start()
        } else {
            val approved = runBlocking { qa.api().conflictLeave(value("companyId"), "mine", id) }!!
            assertEquals("approved", approved.status); assertEquals(2L, approved.funding!!.requiredTicks); assertTrue(before.usedTicks >= 2L)
        }
        findLeave(id, false); assertTrue(model.state.value.leavePage.items.single { it.id == id }.canRequestRevocation)
        leaveClick("leave-revocation-$id"); idle()
        confirm("entitlement-request-revocation"); assertEquals("pending", c.state.value!!.revocation!!.status); shot("revocation-request-pending")
        val pendingProjection = runBlocking { qa.api().conflictLeave(value("companyId"), "mine", id) }!!.revocation!!
        assertEquals(c.state.value!!.revocation!!.id, pendingProjection.id); assertEquals("pending", pendingProjection.status); assertTrue(pendingProjection.canOpen)
        confirm("entitlement-revocation-cancel"); assertEquals("cancelled", c.state.value!!.revocation!!.status); shot("revocation-withdrawn-original-valid")
        click("entitlement-original-leave"); assertEquals("approved", c.state.value!!.leave!!.status)
        confirm("entitlement-request-revocation"); val rid = c.state.value!!.revocation!!.id; assertEquals("pending", c.state.value!!.revocation!!.status)
        compose.runOnIdle { c.clear() }; qa.logout(); start("hr"); open(); openRevocation(rid, true); assertTrue(c.state.value!!.revocation!!.canReview)
        confirm("entitlement-revocation-approve"); assertEquals("approved", c.state.value!!.revocation!!.status); shot("whole-revocation-approved-native")
        click("entitlement-original-leave"); assertEquals("cancelled", c.state.value!!.leave!!.status); shot("original-cancelled-history-preserved"); finish()
        start(); open(); openAccount(before.id); val after = c.state.value!!.account!!; assertEquals(before.reservedTicks, after.reservedTicks); assertEquals(before.usedTicks - if (resuming) 2L else 0L, after.usedTicks); shot("funds-restored-authoritative-account"); finish()
    }
    @Test fun minuteFundingPendingCancellationReleasesOriginalAllocation() {
        assumeTrue(qa.args.getString("phase") == "minute-flow"); start()
        val before = runBlocking { qa.api().entitlementAccount(value("companyId"), value("minuteAccountId")) }
        val id = createLeave("minute", date("minute"))!!; val amount = c.state.value!!.leave!!.funding!!.requiredTicks
        val reserved = runBlocking { qa.api().entitlementAccount(value("companyId"), before.id) }; assertEquals(before.reservedTicks + amount, reserved.reservedTicks)
        findLeave(id, false); leaveClick("leave-cancel-$id"); qa.node(R.string.confirm).performClick(); idle()
        val row = runBlocking { qa.api().conflictLeave(value("companyId"), "mine", id) }!!; assertEquals("cancelled", row.status); shot("pending-minute-leave-cancelled")
        open(); openAccount(before.id); assertEquals(before.reservedTicks, c.state.value!!.account!!.reservedTicks); assertEquals(before.usedTicks, c.state.value!!.account!!.usedTicks); shot("minute-allocation-released"); finish()
    }
    @Test fun explicitDueAccrualPreviewThenUserConfirmedPosting() {
        assumeTrue(qa.args.getString("phase") == "accrual"); start(); open()
        val accrualAccount = cases["accrualAccountIds"]?.jsonObject?.get(if (Locale.getDefault().language == "zh") "zh" else "en")?.jsonPrimitive?.content ?: value("accrualAccountId")
        openAccount(accrualAccount); val before = c.state.value!!.account!!; assertTrue(before.canAccrue)
        click("entitlement-accrual-preview"); val preview = c.state.value!!.accrual!!; assertTrue(preview.canApply); assertTrue(preview.totalTicks > 0); shot("due-accrual-preview-not-posted")
        click("entitlement-accrual-apply"); tag("entitlement-action-confirm").performClick(); idle(); val after = c.state.value!!.account!!; assertEquals(before.id, after.id); assertEquals(before.grantedTicks + preview.totalTicks, after.grantedTicks); assertEquals(0L, after.accrualDueTicks); shot("explicit-accrual-posted"); finish()
    }
    @Test fun realTcpReadFailureClearsLotAndRecoveryReReadsExactId() {
        assumeTrue(qa.args.getString("phase") == "network"); start(); open(); openLot(); val id = c.state.value!!.lot!!.lot.id
        val marker = File(compose.activity.getExternalFilesDir(null), "qa-c3d-network-stage.txt"); marker.writeText("ready"); waitMarker(marker, "offline")
        click("entitlement-refresh", true); assertNull(c.state.value!!.lot); assertNull(c.state.value!!.account); assertNotNull(c.state.value!!.error); shot("tcp-error-clears-sensitive-lot")
        marker.writeText("failed"); waitMarker(marker, "online"); click("entitlement-refresh"); assertEquals(id, c.state.value!!.lot!!.lot.id); shot("tcp-restored-exact-read"); marker.writeText("passed"); finish()
    }
    @Test fun revokedMembershipHidesAllFundsAndRestoredAccessReadsAgain() {
        assumeTrue(qa.args.getString("phase") == "revoke"); start(); qa.nav("leave"); idle()
        tag("leave-tab-balances").performClick(); idle(); assertTrue(model.state.value.leaveBalances!!.fundingAccounts.isNotEmpty())
        tag("leave-entitlements").performClick(); idle(); openLot(); val id = c.state.value!!.lot!!.lot.id
        val marker = File(compose.activity.getExternalFilesDir(null), "qa-c3d-revoke-stage.txt"); marker.writeText("ready"); waitMarker(marker, "revoked")
        click("entitlement-refresh", true); assertNull(c.state.value!!.lot); assertNull(c.state.value!!.account); assertNull(c.state.value!!.configuration); assertTrue(c.state.value!!.accounts.items.isEmpty())
        assertNull(model.state.value.leaveBalances); assertNull(model.state.value.leaveConfiguration); assertTrue(model.state.value.leavePage.items.isEmpty()); shot("revoked-private-values-cleared")
        marker.writeText("failed"); waitMarker(marker, "restored"); click("entitlement-refresh"); assertEquals(id, c.state.value!!.lot!!.lot.id); shot("membership-restored-current-read"); marker.writeText("passed"); finish()
    }
    @Test fun fundedSubmitLostResponseKeepsImmutableOriginalRequest() {
        assumeTrue(qa.args.getString("phase") == "lose-submit"); start(); createLeave("day", date("recovery"), lost = true)
        // Host force-stops/reopens after this stage; deliberately leave the encrypted unknown request intact.
    }
    @Test fun processRestartRecoversCommittedLeaveReceiptWithoutNewSubmit() {
        assumeTrue(qa.args.getString("phase") == "recover-submit"); start(); open(); val pending = c.state.value!!.pending!!
        val proofFile = File(compose.activity.getExternalFilesDir(null), "qa-c3d-recovery-proof.json"); val proof = entitlementJson.parseToJsonElement(proofFile.readText()).jsonObject
        assertEquals(proof.getValue("requestKeyHash").jsonPrimitive.content, hash(pending.requestKey)); assertEquals(proof.getValue("fundingFingerprintHash").jsonPrimitive.content, hash(pending.data.getValue("fundingFingerprint").jsonPrimitive.content))
        if (qa.args.getString("revokedRecovery") == "true") {
            val marker = File(compose.activity.getExternalFilesDir(null), "qa-c3d-revoke-stage.txt"); marker.writeText("ready"); waitMarker(marker, "revoked")
            click("entitlement-recover", true)
            assertNull(c.state.value!!.pending); assertNull(c.state.value!!.configuration); assertNull(c.state.value!!.leave); assertTrue(c.state.value!!.accounts.items.isEmpty())
            assertEquals("unavailable", c.state.value!!.error)
            assertEquals(pending, EncryptedEntitlementJournal(compose.activity).read(pending.identity))
            shot("revoked-receipt-hides-ui-preserves-encrypted-original")
            marker.writeText("failed"); waitMarker(marker, "restored"); click("entitlement-refresh")
            assertEquals(pending, c.state.value!!.pending); assertEquals(pending, EncryptedEntitlementJournal(compose.activity).read(pending.identity))
            shot("restored-identity-recovers-original-key-and-fingerprint"); marker.writeText("passed")
        }
        click("entitlement-recover"); val row = c.state.value!!.leave!!; assertEquals("pending", row.status); assertNull(c.state.value!!.pending); row.funding!!.validate(row.durationMinutes, true)
        assertNull(EncryptedEntitlementJournal(compose.activity).read(pending.identity))
        proofFile.writeText(JsonObject(proof + ("targetIdHash" to JsonPrimitive(hash(row.id))) + ("recovered" to JsonPrimitive(true))).toString()); shot("reopened-original-receipt-and-frozen-funding"); finish()
    }
}
