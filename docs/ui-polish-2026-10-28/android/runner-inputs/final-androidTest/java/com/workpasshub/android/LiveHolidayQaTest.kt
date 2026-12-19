package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.data.*
import com.workpasshub.android.data.entitlement.*
import com.workpasshub.android.data.holiday.*
import com.workpasshub.android.ui.WorkPassViewModel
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

/** Explicit isolated local fixture. UI performs business actions; HTTP readback verifies their real result. */
@RunWith(AndroidJUnit4::class)
class LiveHolidayQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private val c get() = model.holidayController
    private val ent get() = model.entitlementController
    private val cases by lazy { holidayJson.parseToJsonElement(File(compose.activity.getExternalFilesDir(null), "qa-c3e-cases.json").readText()).jsonObject }
    private fun value(key: String) = cases.getValue(key).jsonPrimitive.content
    private fun language() = if (Locale.getDefault().language == "zh") "zh" else "en"
    private fun phaseCase(kind: String) = cases.getValue("applications").jsonObject.getValue(language()).jsonObject.getValue(kind).jsonObject
    private fun tag(key: String) = compose.onNodeWithTag(key)
    private fun idle(allowError: Boolean = false) {
        compose.waitUntil(100_000) { !model.state.value.busy && !model.state.value.loading && c.state.value?.loading != true && ent.state.value?.loading != true }
        if (!allowError) { assertNull(model.state.value.error); assertNull(c.state.value?.error); assertNull(ent.state.value?.error) }
    }
    private fun shot(name: String) = qa.screenshot("c3e-${qa.arg("phase")}-${language()}-${qa.arg("attempt")}-$name")
    private fun click(key: String, scroll: Boolean = false, allowError: Boolean = false) {
        if (scroll) tag("holiday-content").performScrollToNode(hasTestTag(key))
        tag(key).assertIsDisplayed().performClick(); idle(allowError)
    }
    private fun start() {
        assumeTrue(qa.args.getString("holidays") == "true")
        assertEquals("seeded-by-real-http", value("status")); assertEquals(qa.arg("companyId"), value("companyId")); assertEquals("0.11.0", BuildConfig.VERSION_NAME)
        idle(); compose.runOnIdle { c.clear(); ent.clear() }
        if (model.state.value.boot != null && model.state.value.boot!!.user.email != qa.arg("employeeEmail")) qa.logout()
        if (model.state.value.boot == null) {
            Thread.sleep(11_000)
            qa.node(R.string.server_address).performTextReplacement(qa.arg("server")); qa.node(R.string.email).performTextReplacement(qa.arg("employeeEmail")); qa.node(R.string.password).performTextReplacement(qa.arg("password")); qa.node(R.string.password).performImeAction(); qa.waitFor(R.string.home); idle()
        }
        val boot = model.state.value.boot!!
        if (boot.company!!.id != value("companyId")) {
            compose.onNodeWithText(boot.company.name).performClick(); compose.onNodeWithText(boot.companies.single { it.id == value("companyId") }.name).performScrollTo().performClick()
            compose.waitUntil(100_000) { model.state.value.boot?.company?.id == value("companyId") && !model.state.value.busy }; idle()
        }
        qa.nav("leave"); tag("leave-holidays").performClick(); idle(); setMonth(value("month"))
    }
    private fun setMonth(month: String) { tag("holiday-content").performScrollToNode(hasTestTag("holiday-month")); tag("holiday-month").performTextReplacement(month); androidx.test.espresso.Espresso.closeSoftKeyboard(); click("holiday-month-apply", true) }
    private fun openCurrentRecord() {
        click("holiday-history"); var pages = 0
        while (c.state.value!!.history.items.none { it.id == value("currentObservanceId") } && pages++ < 25 && c.state.value!!.history.page * 20 < c.state.value!!.history.total) click("holiday-next", true)
        assertTrue(c.state.value!!.history.items.any { it.id == value("currentObservanceId") }); click("holiday-record-${value("currentObservanceId")}", true)
        assertEquals(value("currentObservanceId"), c.state.value!!.detail!!.id)
    }
    private fun finish() { compose.runOnIdle { c.clear(); ent.clear() }; qa.nav("home"); qa.logout() }
    private fun hash(value: String) = MessageDigest.getInstance("SHA-256").digest(value.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }
    private fun waitMarker(file: File, expected: String) { val until = System.currentTimeMillis() + 120_000; while (file.readText().trim() != expected && System.currentTimeMillis() < until) Thread.sleep(100); assertEquals(expected, file.readText().trim()) }

    @Test fun currentPersonalDatesAndPagedFrozenHistory() {
        assumeTrue(qa.args.getString("phase") == "reads"); start()
        val original = c.state.value!!.days.single { it.date == value("originalOn") }; assertEquals(false, original.holiday); assertTrue("holiday_moved_to_personal_date" in original.reasonCodes)
        tag("holiday-content").performScrollToNode(hasTestTag("holiday-classification-${original.date}")); shot("original-holiday-moved")
        setMonth(value("observedOn").take(7)); val target = c.state.value!!.days.single { it.date == value("observedOn") }; assertEquals(true, target.holiday)
        assertTrue(target.sources.any { it.observanceId == value("currentObservanceId") && it.canOpenRecord })
        click("holiday-source-${value("currentObservanceId")}", true); assertEquals(value("currentObservanceId"), c.state.value!!.detail!!.id); assertNull(c.state.value!!.detail!!.managementReason); assertNull(c.state.value!!.detail!!.applicabilityBasis); shot("exact-personal-record")
        click("holiday-back"); assertNotNull(c.state.value); setMonth(value("month")); click("holiday-history")
        assertTrue(c.state.value!!.history.total >= cases.getValue("minimumHistoryRows").jsonPrimitive.int); assertTrue(c.state.value!!.history.total > 20)
        click("holiday-next", true); assertEquals(2, c.state.value!!.history.page); shot("history-second-page")
        var pages = 0
        while (c.state.value!!.history.items.none { it.id == value("historyId") } && c.state.value!!.history.page > 1 && pages++ < 25) click("holiday-prev", true)
        assertTrue(c.state.value!!.history.items.any { it.id == value("historyId") }); click("holiday-record-${value("historyId")}", true)
        val saved = c.state.value!!.detail!!; assertFalse(saved.sourceCurrent); assertTrue(saved.status in listOf("superseded", "cancelled")); shot("saved-history-source-current-separate")
        val readback = runBlocking { qa.api().holidayObservance(value("companyId"), saved.id) }; assertEquals(saved, readback); finish()
    }
    @Test fun realTcpFailureClearsCalendarAndRestoresExactHistoricalRecord() {
        assumeTrue(qa.args.getString("phase") == "network"); start(); openCurrentRecord()
        val id = c.state.value!!.detail!!.id; val marker = File(compose.activity.getExternalFilesDir(null), "qa-c3e-network-stage.txt")
        marker.writeText("ready"); waitMarker(marker, "offline"); click("holiday-refresh", allowError = true)
        assertNull(c.state.value!!.detail); assertNull(c.state.value!!.configuration); assertTrue(c.state.value!!.days.isEmpty()); assertTrue(c.state.value!!.history.items.isEmpty()); assertNotNull(c.state.value!!.error); shot("tcp-error-private-record-cleared")
        click("holiday-error-close", allowError = true); marker.writeText("failed"); waitMarker(marker, "online"); click("holiday-refresh"); assertEquals(id, c.state.value!!.detail!!.id); shot("tcp-restored-exact-record"); marker.writeText("passed"); finish()
    }
    @Test fun membershipRevocationClearsCurrentAndHistoricalDataThenRestores() {
        assumeTrue(qa.args.getString("phase") == "revoke"); start(); openCurrentRecord()
        val id = c.state.value!!.detail!!.id; val marker = File(compose.activity.getExternalFilesDir(null), "qa-c3e-revoke-stage.txt")
        marker.writeText("ready"); waitMarker(marker, "revoked"); click("holiday-refresh", allowError = true)
        assertEquals("unavailable", c.state.value!!.error); assertNull(c.state.value!!.detail); assertNull(c.state.value!!.configuration); assertTrue(c.state.value!!.history.items.isEmpty()); assertTrue(c.state.value!!.days.isEmpty()); assertNull(model.state.value.leaveConfiguration); assertTrue(model.state.value.leavePage.items.isEmpty()); shot("membership-revoked-all-private-values-cleared")
        click("holiday-error-close", allowError = true); marker.writeText("failed"); waitMarker(marker, "restored"); click("holiday-refresh"); assertEquals(id, c.state.value!!.detail!!.id); shot("membership-restored"); marker.writeText("passed"); finish()
    }
    private fun createLeave(kind: String, lost: Boolean): String? {
        val input = phaseCase(kind); fun v(key: String) = input.getValue(key).jsonPrimitive.content
        compose.runOnIdle { c.clear() }; qa.nav("home"); tag("home-list").performScrollToNode(hasText(qa.text(R.string.leave_new))); qa.node(R.string.leave_new).performClick(); idle()
        tag("leave-policy").performClick(); compose.onNodeWithText(value("managedPolicyName")).performScrollTo().performClick()
        tag("leave-start").performScrollTo().performClick(); qa.selectDate(LocalDate.parse(v("startOn")))
        tag("leave-end").performScrollTo().performClick(); qa.selectDate(LocalDate.parse(v("endOn")))
        qa.node(R.string.leave_reason).performScrollTo().performTextReplacement("Synthetic C3E ${language()} $kind request"); androidx.test.espresso.Espresso.closeSoftKeyboard()
        tag("leave-preview").performScrollTo().performClick(); idle()
        val preview = model.state.value.leavePreview!!; assertEquals(value("managedPolicyId"), preview.policyId); assertNull(preview.funding); assertNotNull(preview.previewFingerprint); assertTrue(preview.canSubmit)
        assertEquals(input.getValue("coverageMinutes").jsonPrimitive.int, preview.durationMinutes)
        val explanations = preview.dayExplanations!!; assertEquals(input.getValue("includedDates").jsonArray.map { it.jsonPrimitive.content }.sorted(), explanations.filter { it.chargeStatus == "included" }.map { it.date }.sorted())
        assertEquals(input.getValue("excludedDates").jsonArray.map { it.jsonPrimitive.content }.sorted(), explanations.filter { it.chargeStatus == "excluded" }.map { it.date }.sorted())
        tag("leave-day-${explanations.last().date}").performScrollTo(); shot("managed-minutes-seen-date-basis")
        val viewedFingerprint = preview.previewFingerprint!!; tag("leave-submit").performScrollTo().performClick(); idle(lost)
        if (lost) {
            val pending = ent.state.value!!.pending!!; assertNull(ent.state.value!!.leave); assertNotNull(ent.state.value!!.error)
            assertEquals(viewedFingerprint, pending.data.getValue("previewFingerprint").jsonPrimitive.content); assertFalse(pending.data.containsKey("fundingFingerprint"))
            val body = buildJsonObject { put("companyId", pending.identity.companyId); put("action", pending.action); put("data", pending.data) }
            File(compose.activity.getExternalFilesDir(null), "qa-c3e-recovery-proof.json").writeText(buildJsonObject { put("requestKeyHash", hash(pending.requestKey)); put("forwardedBodyHash", hash(body.toString())); put("previewFingerprintHash", hash(viewedFingerprint)) }.toString())
            shot("unknown-minute-request-original-fingerprint-retained"); return null
        }
        val row = ent.state.value!!.leave!!; assertEquals("pending", row.status); assertNull(row.funding); assertEquals(preview.durationMinutes, row.durationMinutes); assertEquals(explanations, row.dayExplanations)
        shot("submitted-saved-date-basis"); return row.id
    }
    @Test fun managedMinuteLeavePreviewSubmitAndPendingCancellation() {
        assumeTrue(qa.args.getString("phase") == "leave"); start(); val id = createLeave("leave", false)!!
        compose.runOnIdle { ent.clear() }; qa.nav("leave"); idle()
        var pages = 0; while (model.state.value.leavePage.items.none { it.id == id } && pages++ < 20 && model.state.value.leavePage.items.size < model.state.value.leavePage.total) { qa.node(R.string.load_more).performScrollTo().performClick(); idle() }
        assertTrue(model.state.value.leavePage.items.single { it.id == id }.canCancel)
        compose.onNode(hasScrollToIndexAction()).performScrollToNode(hasTestTag("leave-cancel-$id")); tag("leave-cancel-$id").performScrollTo().performClick(); qa.node(R.string.confirm).performClick(); idle()
        assertEquals("cancelled", runBlocking { qa.api().conflictLeave(value("companyId"), "mine", id) }!!.status); shot("pending-request-cancelled"); finish()
    }
    @Test fun lostManagedMinuteResponseKeepsOriginalPreviewFingerprint() { assumeTrue(qa.args.getString("phase") == "lose-submit"); start(); createLeave("recovery", true) }
    @Test fun processRestartRecoversOriginalMinuteRequestWithoutNewSubmit() {
        assumeTrue(qa.args.getString("phase") == "recover-submit"); start(); compose.runOnIdle { c.clear() }; qa.nav("leave"); tag("leave-entitlements").performClick(); idle()
        val pending = ent.state.value!!.pending!!; val file = File(compose.activity.getExternalFilesDir(null), "qa-c3e-recovery-proof.json"); val proof = holidayJson.parseToJsonElement(file.readText()).jsonObject
        assertEquals(proof.getValue("requestKeyHash").jsonPrimitive.content, hash(pending.requestKey)); assertEquals(proof.getValue("previewFingerprintHash").jsonPrimitive.content, hash(pending.data.getValue("previewFingerprint").jsonPrimitive.content)); assertFalse(pending.data.containsKey("fundingFingerprint"))
        assertEquals(pending, EncryptedEntitlementJournal(compose.activity).read(pending.identity)); tag("entitlement-screen").performScrollToNode(hasTestTag("entitlement-recover")); tag("entitlement-recover").performScrollTo().performClick(); idle()
        val row = ent.state.value!!.leave!!; assertEquals("pending", row.status); assertNull(row.funding); assertNotNull(row.dayExplanations); assertNull(EncryptedEntitlementJournal(compose.activity).read(pending.identity))
        file.writeText(JsonObject(proof + ("targetIdHash" to JsonPrimitive(hash(row.id))) + ("recovered" to JsonPrimitive(true))).toString()); shot("reopened-original-receipt-frozen-date-basis"); finish()
    }
}
