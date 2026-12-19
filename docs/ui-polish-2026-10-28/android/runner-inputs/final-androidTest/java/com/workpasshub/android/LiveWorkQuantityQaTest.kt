package com.workpasshub.android

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.data.workquantity.*
import com.workpasshub.android.ui.WorkPassViewModel
import com.workpasshub.android.ui.workquantity.*
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.util.Locale

/** Read-only native QA, enabled only with a separate real-HTTP synthetic company fixture. */
@RunWith(AndroidJUnit4::class)
class LiveWorkQuantityQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private val c get() = model.quantityController
    private val cases by lazy { quantityJson.parseToJsonElement(File(compose.activity.getExternalFilesDir(null), "qa-c3b-cases.json").readText()).jsonObject }
    private fun value(key: String) = cases.getValue(key).jsonPrimitive.content
    private fun tag(name: String) = compose.onNodeWithTag(name)
    private fun click(list: String, target: String) { tag(list).performScrollToNode(hasTestTag(target)); tag(target).performClick(); idle() }
    private fun idle(allowError: Boolean = false) { compose.waitUntil(100_000) { !model.state.value.loading && !model.state.value.busy && c.state.value?.loading != true }; if (!allowError) { assertNull(model.state.value.error); assertNull(c.state.value?.error) } }
    private fun shot(name: String) = qa.screenshot("c3b-${qa.arg("phase")}-${Locale.getDefault().language}-$name")
    private fun selectCompany(id: String) {
        idle(); val boot = model.state.value.boot!!
        if (boot.company!!.id != id) {
            compose.onNodeWithText(boot.company.name).performClick()
            compose.onNodeWithText(boot.companies.single { it.id == id }.name).performScrollTo().assertIsDisplayed().performClick()
            compose.waitUntil(100_000) { model.state.value.boot?.company?.id == id && !model.state.value.busy }
            idle()
        }
        assertEquals(id, model.state.value.boot!!.company!!.id)
    }
    private fun start(role: String = "employee") {
        assumeTrue(qa.args.getString("workQuantities") == "true")
        assertEquals("seeded-by-real-http", value("status")); assertEquals(qa.arg("companyId"), value("companyId")); assertEquals("0.8.0", BuildConfig.VERSION_NAME)
        idle(); compose.runOnIdle { c.clear() }
        if (model.state.value.boot != null && model.state.value.boot!!.user.email != qa.arg("${role}Email")) qa.logout()
        if (model.state.value.boot == null) {
            Thread.sleep(11_000)
            qa.node(R.string.server_address).performTextReplacement(qa.arg("server")); qa.node(R.string.email).performTextReplacement(qa.arg("${role}Email")); qa.node(R.string.password).performTextReplacement(qa.arg("password")); qa.node(R.string.password).performImeAction()
            qa.waitFor(R.string.home); idle()
        }
        selectCompany(qa.arg("companyId"))
        qa.nav("home"); click("home-list", "home-work-quantities")
        assertEquals(qa.arg("companyId"), c.state.value!!.identity.company)
    }
    private fun openStatement(id: String, assertPagination: Boolean = false) {
        if (assertPagination) {
            val filter = cases["paginationStatus"]?.jsonPrimitive?.content.orEmpty()
            if (c.state.value!!.status != filter) click("quantity-list", "quantity-status-${filter.ifEmpty { "all" }}")
            val minimum = cases["minVisibleStatements"]?.jsonPrimitive?.int ?: 1
            assertTrue(c.state.value!!.records.total >= minimum)
            if (minimum > 20) { click("quantity-list", "quantity-list-next"); assertEquals(2, c.state.value!!.records.page); shot("real-second-page"); click("quantity-list", "quantity-list-previous") }
        }
        var count = 0
        while (c.state.value!!.records.items.none { it.id == id } && c.state.value!!.records.page * c.state.value!!.records.pageSize < c.state.value!!.records.total && count++ < 20) click("quantity-list", "quantity-list-next")
        assertTrue("Exact fixture ID must exist in the authorized paged list", c.state.value!!.records.items.any { it.id == id })
        assertTrue(c.state.value!!.records.items.all { it.sourceCurrent == null && it.confirmedAt != null })
        click("quantity-list", "quantity-open-$id"); assertEquals(id, c.state.value!!.statement!!.id)
    }
    private fun openSource(id: String) {
        click("quantity-detail", "quantity-sources"); var page = 0
        while (c.state.value!!.sources.items.none { it.id == id } && page++ < 20 && c.state.value!!.sources.page * c.state.value!!.sources.pageSize < c.state.value!!.sources.total) click("quantity-source-list", "quantity-sources-next")
        click("quantity-source-list", "quantity-source-$id")
    }
    private fun backFromSource() { tag("quantity-back").performClick(); idle(); tag("quantity-back").performClick(); idle() }
    private fun checkSavedResult(s: QuantityStatement) {
        assertFalse(s.preview.canonicalTimeChanged); assertEquals("not_implemented", s.preview.payrollAdoption)
        val units = cases.getValue("expectedUnits").jsonArray.map { it.jsonPrimitive.content }.toSet()
        assertTrue(s.preview.allowances.map { it.unit }.toSet().containsAll(units))
        s.preview.allowances.forEach { assertEquals("not_calculated", it.amountStatus); assertNull(it.amountMinorUnits) }
        cases["expectedAllowanceLines"]?.jsonArray?.forEach { entry ->
            val e = entry.jsonObject
            val line = s.preview.allowances.single { it.code == e.getValue("code").jsonPrimitive.content && it.date == e.getValue("date").jsonPrimitive.content }
            assertEquals(QuantityFraction(e.getValue("numerator").jsonPrimitive.long, e.getValue("denominator").jsonPrimitive.long), line.quantity)
            if (s.canReadRates) { assertEquals(e.getValue("rateMinorUnits").jsonPrimitive.long, line.rate!!.minorUnits); assertEquals(e.getValue("currency").jsonPrimitive.content, line.rate!!.currency) }
        }
        cases["expectedAdjustments"]?.jsonArray?.forEach { entry ->
            val e = entry.jsonObject; val row = s.preview.adjustments.single { it.businessDate == e.getValue("businessDate").jsonPrimitive.content }
            assertEquals(quantityJson.decodeFromJsonElement<QuantityBuckets>(e.getValue("before")), row.before)
            assertEquals(quantityJson.decodeFromJsonElement<QuantityBuckets>(e.getValue("remaining")), row.remaining)
            assertEquals(e.getValue("deductedMinutes").jsonPrimitive.long, row.deductedMinutes); assertEquals(e.getValue("unappliedMinutes").jsonPrimitive.long, row.unappliedMinutes)
        }
    }
    private fun finish() { compose.runOnIdle { c.clear() }; idle(); qa.logout() }
    @Test fun employeeExactQuantitiesRatesHistoryAndSourcesRemainReadOnly() {
        assumeTrue(qa.args.getString("phase") == "employee"); start(); openStatement(value("statementId"), assertPagination = true)
        val current = c.state.value!!.statement!!; assertTrue(current.canReadRates); assertNull(current.reason); checkSavedResult(current); shot("confirmed-frozen-result")
        current.preview.adjustments.firstOrNull()?.let { adjustment -> click("quantity-detail", "quantity-trace-${adjustment.businessDate}"); shot("adjustment-explanation") }
        current.preview.allowances.forEachIndexed { index, line -> tag("quantity-detail").performScrollToNode(hasTestTag("quantity-allowance-${line.code}-${line.date}")); shot("allowance-$index-${line.unit}") }
        cases["sourceTimesheetId"]?.jsonPrimitive?.content?.let { sourceId ->
            openSource(sourceId); assertEquals(sourceId, c.state.value!!.timesheet!!.id); shot("exact-approved-source")
            backFromSource(); assertEquals(current, c.state.value!!.statement)
        }
        cases["sourceCalculationId"]?.jsonPrimitive?.content?.let { sourceId ->
            openSource(sourceId); assertEquals(sourceId, c.state.value!!.calculation!!["id"]!!.jsonPrimitive.content); shot("exact-saved-calculation-source")
            backFromSource(); assertEquals(current, c.state.value!!.statement)
        }
        cases["oldStatementId"]?.jsonPrimitive?.content?.let { previous ->
            assertEquals(previous, current.replacesId); click("quantity-detail", "quantity-previous"); val old = c.state.value!!.statement!!; assertEquals(previous, old.id); assertEquals("superseded", old.status); assertTrue(old.confirmedAt != null); assertNull(old.reason)
            assertEquals(cases["oldSourceCurrent"]?.jsonPrimitive?.booleanOrNull ?: false, old.sourceCurrent); shot("exact-replaced-history")
            click("quantity-detail", "quantity-replacement"); assertEquals(current.id, c.state.value!!.statement!!.id)
        }
        tag("quantity-back").performClick(); idle()
        cases["unknownStatementId"]?.jsonPrimitive?.content?.let { id ->
            openStatement(id); val saved = c.state.value!!.statement!!.preview
            assertTrue(saved.sources.richDays.isEmpty() || saved.sources.richDays.any { it.raw == null || it.counted == null } || saved.warnings.isNotEmpty())
            if (saved.sources.richDays.isEmpty()) tag("quantity-detail").performScrollToNode(hasText(qt("No verified detailed attendance calculation is saved here. Approved factual minutes remain available; missing detailed buckets are unknown, not zero.", "此记录没有已核验的详细考勤计算；已批准事实分钟仍可读取，缺少的详细分钟类别是未知，不当作零。")))
            else if (saved.sources.richDays.any { it.raw == null || it.counted == null }) tag("quantity-detail").performScrollToNode(hasText(qt("Detailed input is unavailable. It is not zero.", "详细输入不可用，不当作零。")))
            shot("unknown-is-not-zero"); tag("quantity-back").performClick(); idle()
        }
        tag("quantity-back").performClick(); idle()
        val other = runBlocking { qa.api().bootstrap(qa.arg("companyId")).companies.first { it.id != qa.arg("companyId") } }
        selectCompany(other.id); assertNull(c.state.value); selectCompany(qa.arg("companyId")); assertNull(c.state.value); finish()
    }
    @Test fun completeScopeForemanReadsQuantitiesButNeverRatesOrManagementNotes() {
        assumeTrue(qa.args.getString("phase") == "foreman"); start("reviewer"); assertTrue(c.state.value!!.configuration!!.canReadTeam); click("quantity-list", "quantity-scope-team"); openStatement(value("statementId"))
        val record = c.state.value!!.statement!!; checkSavedResult(record); assertFalse(record.canReadRates); assertNull(record.reason)
        record.preview.allowances.forEach { assertEquals("withheld", it.rateVisibility); assertNull(it.rate) }
        val first = record.preview.allowances.first(); tag("quantity-detail").performScrollToNode(hasTestTag("quantity-allowance-${first.code}-${first.date}")); tag("quantity-rate").assertDoesNotExist(); shot("rates-withheld-not-missing"); finish()
    }
    @Test fun closedTcpConnectionClearsRatesAndRecoversExactStatement() {
        assumeTrue(qa.args.getString("phase") == "network"); start(); openStatement(value("statementId")); val original = c.state.value!!.statement!!
        val marker = File(compose.activity.getExternalFilesDir(null), "qa-c3b-network-stage.txt")
        fun waitFor(stage: String) { val until = System.currentTimeMillis() + 60_000; while (marker.readText().trim() != stage && System.currentTimeMillis() < until) Thread.sleep(100); assertEquals(stage, marker.readText().trim()) }
        marker.writeText("ready"); waitFor("offline"); tag("quantity-refresh").performClick(); idle(allowError = true); assertNull(c.state.value!!.statement); assertNotNull(c.state.value!!.error); shot("tcp-error-old-rates-cleared")
        marker.writeText("failed"); waitFor("online"); compose.onNodeWithText(qt("OK", "确定")).performClick(); tag("quantity-refresh").performClick(); idle(); assertEquals(original, c.state.value!!.statement); shot("exact-result-restored"); marker.writeText("passed"); finish()
    }
    @Test fun restrictedForemanHasNoHiddenStatementAndExactIdIsStillDenied() {
        assumeTrue(qa.args.getString("phase") == "restricted"); start("restricted"); click("quantity-list", "quantity-scope-team")
        val visible = mutableSetOf<String>(); var page = 0
        do { visible.addAll(c.state.value!!.records.items.map { it.id }); val rows = c.state.value!!.records
            if (rows.page * rows.pageSize >= rows.total) break
            check(page++ < 20); click("quantity-list", "quantity-list-next")
        } while (true)
        assertFalse(visible.contains(value("statementId"))); cases["oldStatementId"]?.jsonPrimitive?.content?.let { assertFalse(visible.contains(it)) }
        cases["restrictedVisibleStatementIds"]?.jsonArray?.let { expected -> assertEquals(expected.map { it.jsonPrimitive.content }.toSet(), visible) }
        shot("partial-scope-hidden-target")
        val failure = runBlocking { runCatching { qa.api().quantityStatement(qa.arg("companyId"), value("statementId")) }.exceptionOrNull() }
        assertTrue(failure is com.workpasshub.android.data.ApiException && failure.status in listOf(403, 404)); finish()
    }
    @Test fun membershipRevocationClearsAuthorizedSnapshotThenRequiresFreshReadAfterRestore() {
        assumeTrue(qa.args.getString("phase") == "revoke"); start("reviewer"); click("quantity-list", "quantity-scope-team"); openStatement(value("statementId"))
        val original = c.state.value!!.statement!!
        val marker = File(compose.activity.getExternalFilesDir(null), "qa-c3b-revoke-stage.txt")
        fun waitFor(stage: String) { val until = System.currentTimeMillis() + 180_000; while (marker.readText().trim() != stage && System.currentTimeMillis() < until) Thread.sleep(100); assertEquals(stage, marker.readText().trim()) }
        marker.writeText("ready"); waitFor("revoked")
        tag("quantity-refresh").performClick(); idle(allowError = true)
        val denied = c.state.value!!; assertTrue(denied.unavailable); assertEquals("unavailable", denied.error)
        assertNull(denied.statement); assertNull(denied.configuration); assertTrue(denied.records.items.isEmpty()); assertTrue(denied.sources.items.isEmpty()); assertNull(denied.timesheet); assertNull(denied.calculation)
        shot("membership-revoked-detail-cleared"); marker.writeText("failed"); waitFor("restored")
        compose.onNodeWithText(qt("OK", "确定")).performClick(); tag("quantity-back").performClick(); idle()
        openStatement(original.id); assertEquals(original, c.state.value!!.statement); shot("restored-fresh-authorized-read"); marker.writeText("passed"); finish()
    }
}
