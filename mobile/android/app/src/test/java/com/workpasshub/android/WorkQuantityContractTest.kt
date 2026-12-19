package com.workpasshub.android

import com.workpasshub.android.data.*
import com.workpasshub.android.data.workquantity.*
import com.workpasshub.android.ui.workquantity.*
import kotlinx.coroutines.*
import kotlinx.serialization.json.*
import okhttp3.CookieJar
import okhttp3.mockwebserver.*
import org.junit.Assert.*
import org.junit.Test
import java.net.InetAddress
import java.util.Locale
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.TimeUnit

/** Synthetic loopback transport: verifies wire scope, authoritative snapshots and denied/late responses. */
class WorkQuantityContractTest {
    @get:org.junit.Rule val localizedResources = InlineXmlResourcesRule()

    private fun boot() = Bootstrap(User("user"), company = Company("company", "Quantity QA"), membership = Membership("member", "employee", "person"), permissions = listOf("self.read"))
    private val period = QuantityPeriod("2026-10-01", "2026-10-31")
    private val config = QuantityConfiguration(false, false, false, "person", "Asia/Singapore", "configured", listOf("payroll_adoption", "public_holiday_entitlement_credit"), QuantityLimits(31, 1000, 2000, 5, 8, 50))
    private val summary = QuantitySummary("statement", 2, "person", "Synthetic employee", period.startOn, period.endOn, "confirmed", 1, 2, null, true)
    private val ref = QuantitySourceReference("timesheet", "time", "2026-10-23", 3, true)
    private val policy = QuantityPolicyReference("allowance", "policy-v1", "policy", 1, "MEAL", "Saved meal", "2026-10-01", "2026-10-15")
    private val allowance = QuantityAllowance("policy-v1", "MEAL", "Saved meal", "2026-10-12", "date/2026-10-12", listOf("time"), "hour", QuantityFraction(95, 60), QuantityRate("SGD", 250, QuantityFraction(1, 1)), "provided", "not_calculated", null)
    private val preview = QuantityPreview("person", "Synthetic employee", period, "Asia/Singapore", "ready", "frozen-input", listOf(ref), QuantitySources(period, listOf(QuantityDay("2026-10-23", 480, 60, listOf("time"), listOf(QuantitySite("site", 480, 60, listOf("time"))))), emptyList(), emptyList(), emptyList()), listOf(policy), emptyList(), listOf(allowance), emptyList(), emptyList(), true, false, false, "not_implemented")
    private val statement = QuantityStatement("statement", 2, "person", "Synthetic employee", period.startOn, period.endOn, "confirmed", 1, 2, true, true, "HR recorder", "HR confirmer", "old-statement", null, null, preview, false, false, false, true, true)
    private inner class Backend : Dispatcher() {
        val calls = CopyOnWriteArrayList<RecordedRequest>()
        var configuration = config
        var detail = statement
        var rows = listOf(summary)
        var total = 1
        var references = listOf(ref)
        var deny: String? = null
        var errorStatus = 403
        var delayMs = 0L
        var requestedPage: Int? = null
        fun error(status: Int) = MockResponse().setResponseCode(status).setBody("""{"code":-1,"message":"Private raw error must not appear","reasonCode":"internal_scope_detail"}""")
        fun ok(value: JsonElement) = MockResponse().setBody(buildJsonObject { put("code", 0); put("data", value) }.toString()).setBodyDelay(delayMs, TimeUnit.MILLISECONDS)
        override fun dispatch(request: RecordedRequest): MockResponse {
            calls += request
            if (request.method != "GET") return error(405)
            val view = request.requestUrl!!.queryParameter("view").orEmpty()
            if (view == deny || request.requestUrl!!.encodedPath == deny) return error(errorStatus)
            return when (view) {
                "configuration" -> ok(quantityJson.encodeToJsonElement(configuration))
                "statements" -> {
                    val page = request.requestUrl!!.queryParameter("page")!!.toInt(); requestedPage = page
                    ok(quantityJson.encodeToJsonElement(Page(if (page > (total + 19) / 20) emptyList() else rows, total, page, 20)))
                }
                "statement" -> {
                    val id = request.requestUrl!!.queryParameter("id")!!
                    ok(quantityJson.encodeToJsonElement(if (id == "old-statement") detail.copy(id = id, status = "superseded", sourceCurrent = false, replacedById = "statement", replacesId = null, preview = detail.preview.copy(sourceCurrent = false)) else detail))
                }
                "sources" -> ok(quantityJson.encodeToJsonElement(Page(references, references.size)))
                else -> if (request.requestUrl!!.encodedPath == "/api/hr/mobile/timesheets") ok(quantityJson.encodeToJsonElement(Page(listOf(Timesheet("time", "person", "site", ref.date, normalMinutes = 480, otMinutes = 60, status = "approved")), 1))) else error(404)
            }
        }
    }
    private inner class Harness(scope: CoroutineScope, val backend: Backend, web: MockWebServer) {
        var boot = boot()
        var denied = 0; var expired = 0
        val api = WorkPassApi("http://127.0.0.1:${web.port}/", CookieJar.NO_COOKIES)
        val c = WorkQuantityController(scope, { api }, { boot }, { expired++ }, { denied++ })
        suspend fun idle() { withTimeout(8000) { while (c.state.value?.loading == true) delay(5) } }
        suspend fun open() { c.open(); idle() }
        suspend fun detail() { open(); c.openSummary(c.state.value!!.records.items.single()); idle() }
    }
    private suspend fun test(scope: CoroutineScope, block: suspend (Harness) -> Unit) {
        MockWebServer().use { web -> val backend = Backend(); web.dispatcher = backend; web.start(InetAddress.getByName("127.0.0.1"), 0); val h = Harness(scope, backend, web); try { block(h) } finally { h.c.clear() } }
    }
    @Test fun exactFractionsAndRateFormattingDoNotRoundQuantitiesOrMultiplyMoney() {
        assertEquals("19/12", QuantityFraction(95, 60).exact()); assertEquals("0", QuantityFraction(0, 60).exact())
        assertEquals("9007199254740991/60", QuantityFraction(9007199254740991, 60).exact())
        assertTrue(runCatching { QuantityFraction(1, 0).exact() }.isFailure)
        val old = Locale.getDefault(); try { Locale.setDefault(Locale.ENGLISH); assertEquals("SGD 2.50 / 1 hours", quantityRate(allowance.rate!!, "hour")); assertEquals("JPY 250 / 1 occurrences", quantityRate(allowance.rate!!.copy(currency = "JPY"), "occurrence")) } finally { Locale.setDefault(old) }
        assertNull(allowance.amountMinorUnits); assertEquals("not_calculated", allowance.amountStatus)
    }
    @Test fun allowanceOnlyIsExplicitAndLegacySnapshotDoesNotAcquireMode() {
        val legacy = quantityJson.encodeToJsonElement(statement)
        assertFalse(legacy.jsonObject.getValue("preview").jsonObject.containsKey("mode"))
        quantityJson.decodeFromJsonElement<QuantityStatement>(legacy).validate("statement")
        val only = statement.copy(preview = preview.copy(mode = "allowance_only"))
        val restored = quantityJson.decodeFromJsonElement<QuantityStatement>(quantityJson.encodeToJsonElement(only))
        assertEquals("allowance_only", restored.preview.mode)
        restored.validate("statement")
        statement.copy(preview = preview.copy(mode = "all")).validate("statement")
    }
    @Test fun unknownModeAndAllowanceOnlyWithAdjustmentAuthorityAreRejected() {
        assertTrue(runCatching { statement.copy(preview = preview.copy(mode = "future_unknown")).validate("statement") }.isFailure)
        val buckets = QuantityBuckets(480, 0, 0, 0, 0)
        val adjustment = QuantityAdjustment("policy", "2026-10-23", "calculation", listOf("time"), buckets, buckets, 0, 0, emptyList())
        assertTrue(runCatching { statement.copy(preview = preview.copy(mode = "allowance_only", adjustments = listOf(adjustment))).validate("statement") }.isFailure)
        statement.copy(preview = preview.copy(mode = "all", adjustments = listOf(adjustment))).validate("statement")
    }
    @Test fun missingAndWithheldRatesAreDifferentFromRealZeroAndUnknownCodesAreGeneric() {
        val hidden = allowance.copy(rate = null, rateVisibility = "withheld")
        statement.copy(canReadRates = false, preview = preview.copy(allowances = listOf(hidden))).validate("statement")
        val missing = hidden.copy(rateVisibility = "unavailable")
        statement.copy(preview = preview.copy(allowances = listOf(missing))).validate("statement")
        statement.copy(preview = preview.copy(allowances = listOf(allowance.copy(rate = allowance.rate!!.copy(minorUnits = 0))))).validate("statement")
        assertNotEquals(quantityLabel("withheld"), quantityLabel("rate_unavailable")); assertFalse(quantityLabel("private_internal_secret").contains("private_internal_secret"))
    }
    @Test fun concealedRatePayloadOrInventedMonetaryAmountIsRejected() {
        assertTrue(runCatching { statement.copy(canReadRates = false).validate("statement") }.isFailure)
        assertTrue(runCatching { statement.copy(preview = preview.copy(allowances = listOf(allowance.copy(rateVisibility = "withheld")))).validate("statement") }.isFailure)
        assertTrue(runCatching { statement.copy(preview = preview.copy(allowances = listOf(allowance.copy(amountMinorUnits = 396)))).validate("statement") }.isFailure)
        assertTrue(runCatching { statement.copy(preview = preview.copy(canonicalTimeChanged = true)).validate("statement") }.isFailure)
    }
    @Test fun missingRequiredQuantityNeverDecodesAsZero() {
        val json = quantityJson.encodeToJsonElement(allowance).jsonObject
        assertTrue(runCatching { quantityJson.decodeFromJsonElement<QuantityAllowance>(JsonObject(json - "quantity")) }.isFailure)
        val number = quantityJson.parseToJsonElement("""{"numerator":0}""")
        assertTrue(runCatching { quantityJson.decodeFromJsonElement<QuantityFraction>(number) }.isFailure)
    }
    @Test fun listUsesServerMineScopeAndSummaryNeverClaimsCurrentSource() = runBlocking {
        test(this) { h -> h.open(); val state = h.c.state.value!!; assertNull(state.records.items.single().sourceCurrent); assertNull(state.statement)
            val request = h.backend.calls.last(); assertEquals("company", request.requestUrl!!.queryParameter("companyId")); assertEquals("mine", request.requestUrl!!.queryParameter("scope")); assertEquals("20", request.requestUrl!!.queryParameter("pageSize")); assertNull(request.requestUrl!!.queryParameter("personId")); assertNotNull(request.getHeader("X-Hr-Locale")); assertTrue(h.backend.calls.all { it.method == "GET" }) }
    }
    @Test fun employeeCannotChangeScopeToTeamAndConfigurationStillControlsIt() = runBlocking {
        test(this) { h -> h.open(); val count = h.backend.calls.count { it.requestUrl!!.queryParameter("view") == "statements" }; h.c.list(scope = "team"); h.idle(); assertTrue(h.c.state.value!!.unavailable); assertEquals(count, h.backend.calls.count { it.requestUrl!!.queryParameter("view") == "statements" }); assertTrue(h.c.state.value!!.records.items.isEmpty()) }
    }
    @Test fun foremanTeamNeedsExplicitCapabilityAndNeverGetsRateFromSnapshot() = runBlocking {
        test(this) { h -> h.backend.configuration = config.copy(canReadTeam = true); h.backend.detail = statement.copy(canReadRates = false, preview = preview.copy(allowances = listOf(allowance.copy(rate = null, rateVisibility = "withheld"))))
            h.open(); h.c.list(scope = "team"); h.idle(); h.c.openSummary(h.c.state.value!!.records.items.single()); h.idle(); assertFalse(h.c.state.value!!.statement!!.canReadRates); assertNull(h.c.state.value!!.statement!!.preview.allowances.single().rate) }
    }
    @Test fun historicalPreciseIdIgnoresDisplayedPageAndUsesFrozenPolicyRate() = runBlocking {
        test(this) { h -> h.detail(); h.c.related("old-statement"); h.idle(); val value = h.c.state.value!!.statement!!; assertEquals("superseded", value.status); assertFalse(value.sourceCurrent); assertEquals(1, value.preview.policyReferences.single().revision); assertEquals(250L, value.preview.allowances.single().rate!!.minorUnits)
            val query = h.backend.calls.last().requestUrl!!; assertEquals("old-statement", query.queryParameter("id")); assertNull(query.queryParameter("month")); assertNull(query.queryParameter("startOn")); assertFalse(h.backend.calls.any { it.requestUrl!!.queryParameter("view").orEmpty().contains("Policy") }) }
    }
    @Test fun forgedOrUnavailableSummaryAndSourceCannotTriggerDetailReads() = runBlocking {
        test(this) { h -> h.open(); val size = h.backend.calls.size; h.c.openSummary(summary.copy(id = "not-in-page")); h.idle(); assertEquals(size, h.backend.calls.size)
            h.c.openSummary(summary); h.idle(); h.backend.references = listOf(ref.copy(canOpen = false)); h.c.sources(); h.idle(); val after = h.backend.calls.size; h.c.openSource(h.c.state.value!!.sources.items.single()); h.idle(); assertEquals(after, h.backend.calls.size); assertNull(h.c.state.value!!.timesheet) }
    }
    @Test fun exactSourceIsReadOnlyAndDoesNotUseCurrentMonthFilter() = runBlocking {
        test(this) { h -> h.detail(); h.c.sources(); h.idle(); h.c.openSource(ref); h.idle(); assertEquals(480, h.c.state.value!!.timesheet!!.normalMinutes); assertEquals(60, h.c.state.value!!.timesheet!!.otMinutes)
            val req = h.backend.calls.last(); assertEquals("time", req.requestUrl!!.queryParameter("id")); assertNull(req.requestUrl!!.queryParameter("month")); assertTrue(h.backend.calls.all { it.method == "GET" }) }
    }
    @Test fun forbiddenExactSourceClearsParentRateAndAllSensitiveCaches() = runBlocking {
        test(this) { h -> h.detail(); h.c.sources(); h.idle(); h.c.openSource(ref); h.idle(); h.backend.deny = "/api/hr/mobile/timesheets"; h.c.refresh(); h.idle(); val s = h.c.state.value!!; assertNull(s.timesheet); assertNull(s.statement); assertNull(s.configuration); assertTrue(s.records.items.isEmpty()); assertTrue(s.sources.items.isEmpty()); assertTrue(s.unavailable); assertEquals(1, h.denied) }
    }
    @Test fun sourceChangesPreserveLegibleHistoricalValuesWithoutCurrentPolicyRefill() = runBlocking {
        test(this) { h -> h.backend.detail = statement.copy(sourceCurrent = false, preview = preview.copy(sourceCurrent = false, policyReferences = emptyList())); h.detail(); val s = h.c.state.value!!.statement!!; assertFalse(s.sourceCurrent); assertEquals(QuantityFraction(95, 60), s.preview.allowances.single().quantity); assertTrue(s.preview.policyReferences.isEmpty()) }
    }
    @Test fun mismatchedPersonOrRecordNeverBecomesVisible() = runBlocking {
        test(this) { h -> h.backend.detail = statement.copy(personId = "different"); h.detail(); assertNull(h.c.state.value!!.statement); assertNotNull(h.c.state.value!!.error) }
    }
    @Test fun lostReadClearsOldCurrentDetailsAndRefreshRestoresExactHistoricalResult() = runBlocking {
        test(this) { h -> h.detail(); val before = h.c.state.value!!.statement; h.backend.deny = "statement"; h.backend.errorStatus = 503; h.c.refresh(); h.idle(); assertNull(h.c.state.value!!.statement); assertNotNull(h.c.state.value!!.error)
            h.backend.deny = null; h.c.refresh(); h.idle(); assertEquals(before, h.c.state.value!!.statement) }
    }
    @Test fun failedListRefreshDoesNotKeepOldRatesOrOldCurrentList() = runBlocking {
        test(this) { h -> h.open(); h.backend.deny = "configuration"; h.backend.errorStatus = 503; h.c.refresh(); h.idle(); assertTrue(h.c.state.value!!.records.items.isEmpty()); assertNull(h.c.state.value!!.configuration) }
    }
    @Test fun unauthorizedReadClearsModuleAndExpiresWholeSession() = runBlocking {
        test(this) { h -> h.detail(); h.backend.deny = "statement"; h.backend.errorStatus = 401; h.c.refresh(); h.idle(); assertNull(h.c.state.value); assertEquals(1, h.expired) }
    }
    @Test fun oldServer404IsUnsupportedButMissingStatementIsDenied() = runBlocking {
        test(this) { h -> h.backend.deny = "configuration"; h.backend.errorStatus = 404; h.open(); assertTrue(h.c.state.value!!.unsupported); assertFalse(h.c.state.value!!.unavailable)
            h.backend.deny = null; h.detail(); h.backend.deny = "statement"; h.c.refresh(); h.idle(); assertTrue(h.c.state.value!!.unavailable); assertFalse(h.c.state.value!!.unsupported) }
    }
    @Test fun pageShrinkRequeriesLastValidPageOnce() = runBlocking {
        test(this) { h -> h.open(); h.backend.total = 20; h.c.list(2); h.idle(); assertEquals(1, h.c.state.value!!.records.page); assertEquals(listOf("2", "1"), h.backend.calls.filter { it.requestUrl!!.queryParameter("view") == "statements" }.takeLast(2).map { it.requestUrl!!.queryParameter("page") }) }
    }
    @Test fun companyChangeDropsLateResponseAndCannotRestorePreviousRates() = runBlocking {
        test(this) { h -> h.detail(); h.backend.delayMs = 160; h.c.refresh(); delay(30); h.boot = h.boot.copy(company = Company("other-company", "Other")); delay(220); h.idle(); assertNull(h.c.state.value); assertEquals(1, h.denied) }
    }
    @Test fun rebindingPermissionChangeAndLogoutCancelOldContext() = runBlocking {
        test(this) { h -> h.detail(); h.backend.delayMs = 160; h.c.refresh(); delay(30); h.boot = h.boot.copy(membership = h.boot.membership!!.copy(personId = "rebound"), permissions = emptyList()); delay(220); h.idle(); assertNull(h.c.state.value)
            h.boot = boot(); h.backend.delayMs = 0; h.detail(); h.backend.delayMs = 160; h.c.refresh(); h.c.clear(); delay(220); assertNull(h.c.state.value) }
    }
    @Test fun managerUsesServerConfirmedOnlyBeforePagingEvenForCancelledHistory() = runBlocking {
        test(this) { h -> h.backend.configuration = config.copy(canManage = true, canReadTeam = true); h.open(); h.c.list(scope = "team", status = "cancelled"); h.idle()
            val url = h.backend.calls.last().requestUrl!!; assertEquals("true", url.queryParameter("confirmedOnly")); assertEquals("cancelled", url.queryParameter("status")); assertEquals("team", url.queryParameter("scope")) }
    }
    @Test fun neverConfirmedDraftCannotSlipThroughSummaryOrDetailPayload() = runBlocking {
        test(this) { h -> h.backend.rows = listOf(summary.copy(status = "cancelled", confirmedAt = null)); h.open(); assertTrue(h.c.state.value!!.records.items.isEmpty()); assertNotNull(h.c.state.value!!.error)
            h.backend.rows = listOf(summary); h.backend.detail = statement.copy(status = "draft", confirmedAt = null); h.detail(); assertNull(h.c.state.value!!.statement) }
    }
    @Test fun changedBindingInConfigurationStopsBeforeAnyListRequest() = runBlocking {
        test(this) { h -> h.backend.configuration = config.copy(personId = "new-binding"); h.open(); assertNull(h.c.state.value!!.configuration); assertTrue(h.backend.calls.none { it.requestUrl!!.queryParameter("view") == "statements" }) }
    }
    @Test fun teamScope404AfterSuccessfulConfigurationIsDeniedNotUnsupported() = runBlocking {
        test(this) { h -> h.backend.configuration = config.copy(canReadTeam = true); h.backend.deny = "statements"; h.backend.errorStatus = 404; h.open(); assertTrue(h.c.state.value!!.unavailable); assertFalse(h.c.state.value!!.unsupported); assertNull(h.c.state.value!!.configuration) }
    }
    @Test fun largeRequestedAdjustmentRemainsExactEvenWhenTargetAllocationIsSmall() {
        val value = quantityJson.decodeFromString<QuantityTrace>("""{"code":"quantity_segment_step","ruleId":"segment","date":"2026-10-23","inputMinutes":223200,"segmentCount":223200,"requestedMinutes":9963648000,"appliedMinutes":223200,"unappliedMinutes":9963424800}""")
        assertEquals(9963648000L, value.requestedMinutes); assertEquals(9963424800L, value.unappliedMinutes)
        assertTrue(quantityMinutes(value.requestedMinutes!!).startsWith("9963648000"))
    }
    @Test fun frozenAllowanceExplanationIsOptionalAndNeverContainsOrFetchesLiveRate() = runBlocking {
        val explanation = QuantityAllowanceExplanation("canonical_work", "fixed_period", "calendar_date", false, 60, "whole", 480, "calendar_month", "qualified_days", QuantityFraction(1, 2), "meal", true)
        test(this) { h ->
            val hidden = allowance.copy(rate = null, rateVisibility = "withheld")
            h.backend.detail = statement.copy(canReadRates = false, preview = preview.copy(policyReferences = listOf(policy.copy(allowance = explanation)), allowances = listOf(hidden)))
            h.detail(); val result = h.c.state.value!!.statement!!
            assertEquals("qualified_days", result.preview.policyReferences.single().allowance!!.proration)
            assertEquals("1/2", result.preview.policyReferences.single().allowance!!.maximumQuantity!!.exact())
            assertNull(result.preview.allowances.single().rate)
            assertFalse(quantityJson.encodeToJsonElement(explanation).jsonObject.containsKey("rate"))
            assertFalse(h.backend.calls.any { it.requestUrl!!.queryParameter("view").orEmpty().contains("Policy") })
            assertNull(quantityJson.decodeFromJsonElement<QuantityPolicyReference>(quantityJson.encodeToJsonElement(policy)).allowance)
            val invalidPolicy = policy.copy(allowance = explanation.copy(maximumQuantity = QuantityFraction(1, 0)))
            val invalidStatement = result.copy(preview = result.preview.copy(policyReferences = listOf(invalidPolicy)))
            assertTrue(runCatching { invalidStatement.validate("statement") }.isFailure)
        }
    }
}
