package com.workpasshub.android

import com.workpasshub.android.data.payroll.*
import com.workpasshub.android.ui.payroll.*
import kotlinx.coroutines.*
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

class PayrollWindowsTest {
    private inline fun <reified T> sectionPage(value: PayrollPage<T>) = PayrollFixtures.ok(JsonObject(payrollJson.encodeToJsonElement(value).jsonObject + mapOf("settlementRepresentation" to JsonPrimitive("published_financial_v4"), "sectionReadStamp" to PayrollFixtures.sectionStamp())))
    private val window = PayrollWindowPeriod("regular_window", "window", "2026-10-16", "2026-10-31", "2026-11", "2026-11-05", listOf("2026-10"), "Asia/Singapore", "month_end")
    private fun wire(detail: Boolean = true, period: PayrollWindowPeriod = window): JsonObject {
        val old = if (detail) payrollJson.encodeToJsonElement(PayrollFixtures.detail) else payrollJson.encodeToJsonElement(PayrollFixtures.summary())
        return JsonObject(PayrollFixtures.v2(old).jsonObject + ("period" to payrollJson.encodeToJsonElement(period)))
    }
    private fun round(employee: Boolean = true) = PayrollWindowRounding("monthly_component_cumulative", "2026-10", "component", "half_up", if(employee) "current_only" else "complete",
        if(employee) null else PayrollWindowCumulative(PayrollExactFraction("2147483648", "1"), 2_147_483_648L),
        PayrollWindowCurrent(PayrollExactFraction("1", "2"), 1, 0, -1),
        if(employee) null else PayrollWindowCumulative(PayrollExactFraction("4294967297", "2"), 2_147_483_648L), "allocation")
    private fun install(h: PayrollHarness, intercept: (okhttp3.mockwebserver.RecordedRequest) -> okhttp3.mockwebserver.MockResponse? = { null }) {
        fun publicRow(detail: Boolean): JsonObject {
            val row = wire(detail).toMutableMap()
            row["settlementRepresentation"] = JsonPrimitive("published_financial_v4")
            row["publicVersionBasis"] = JsonPrimitive("payroll_publication_revision")
            row["version"] = JsonPrimitive(2)
            if (detail) {
                row["paymentCount"] = JsonNull; row["paymentCountAsOf"] = JsonNull; row["publishedFinancialSnapshot"] = JsonNull
                val payment = PayrollFixtures.detail.currentPayment.copy(paidCents = null, bankReservedCents = null, outstandingCents = null, availableToPayCents = null, status = "unavailable", canOpenPaymentRecords = false)
                row["currentPayment"] = payrollJson.encodeToJsonElement(payment)
            }
            return JsonObject(row)
        }
        h.custom = { r -> intercept(r) ?: when(r.requestUrl!!.queryParameter("view")) {
            "payrolls" -> PayrollFixtures.ok(JsonObject(payrollJson.encodeToJsonElement(PayrollFixtures.page(listOf(publicRow(false)))).jsonObject + mapOf("settlementRepresentation" to JsonPrimitive("published_financial_v4"), "publicVersionBasis" to JsonPrimitive("payroll_publication_revision"), "unsupportedLegacyCount" to JsonPrimitive(0))))
            "payroll" -> PayrollFixtures.ok(publicRow(true))
            else -> null
        } }
    }

    @Test fun v2CoverageAndPostingAreIndependentAndOldMonthsStayStrict() {
        window.validate("source")
        val detail = payrollWindowsDetail(wire()); detail.validate("pay", "person", "mine")
        assertEquals("2026-11", detail.period); assertEquals("2026-10-16", detail.periodDetails.startOn)
        assertEquals(window, detail.windowPeriod)
        assertTrue(runCatching { detail.periodDetails.validate(detail.period) }.isFailure)
        val old = payrollWindowsDetail(PayrollFixtures.v2(payrollJson.encodeToJsonElement(PayrollFixtures.detail)))
        old.validate("pay", "person", "mine"); assertEquals("source_month", old.windowPeriod!!.kind); assertNull(old.windowPeriod.windowId)
        assertTrue(runCatching { old.windowPeriod.copy(startOn = "2026-11-02").validate("source") }.isFailure)
        assertTrue(runCatching { payrollWindowsDetail(payrollJson.encodeToJsonElement(PayrollFixtures.detail)) }.isFailure)
    }
    @Test fun inclusive31DaysCanSpanThreeMonthsBut32DaysOrWrongMonthSetCannot() {
        val valid = window.copy(startOn = "2027-01-31", endOn = "2027-03-02", naturalMonths = listOf("2027-01", "2027-02", "2027-03"))
        valid.validate("source")
        val bad = listOf(valid.copy(endOn = "2027-03-03"), valid.copy(naturalMonths = listOf("2027-01", "2027-03")), valid.copy(startOn = "2027-03-03"), valid.copy(startOn = "1999-12-31"), window.copy(windowId = null), window.copy(scheduledPayOn = null), window.copy(fixedAllowancePosting = "implicit"))
        bad.forEach { assertTrue(runCatching { it.validate("source") }.isFailure) }
        window.copy(startOn = "2028-02-29", endOn = "2028-02-29", naturalMonths = listOf("2028-02")).validate("source")
    }
    @Test fun legacyV1CannotInjectAnInternalRangeToBypassFullMonthValidation() {
        val raw = payrollJson.encodeToJsonElement(PayrollFixtures.detail).jsonObject
        val injected = JsonObject(raw + mapOf("windowPeriod" to payrollJson.encodeToJsonElement(window), "periodDetails" to payrollJson.encodeToJsonElement(PayrollPeriod("2026-11", window.startOn, window.endOn, window.timezone))))
        val old = payrollJson.decodeFromJsonElement<PayrollDetail>(injected)
        assertNull(old.windowPeriod); assertTrue(runCatching { old.validate("pay", "person", "mine") }.isFailure)
    }
    @Test fun employeeCurrentShareCannotLeakAnotherWindowsCumulativeAmount() {
        val value = round(); value.validate(true)
        assertEquals(-1L, value.current.roundingAdjustmentCents); assertEquals(0L, value.current.allocatedCents)
        assertTrue(runCatching { round(false).validate(true) }.isFailure)
        assertTrue(runCatching { value.copy(prior = round(false).prior).validate(true) }.isFailure)
        assertTrue(runCatching { value.copy(cumulative = round(false).cumulative).validate(true) }.isFailure)
        val line = PayrollFixtures.line.copy(amountCents = 0, windowRounding = value)
        line.validate(true)
        assertTrue(runCatching { line.copy(amountCents = 1).validate(true) }.isFailure)
    }
    @Test fun financeCumulativeUsesLongIndependentOfThePerPayrollCap() {
        round(false).validate(false)
        round(false).copy(prior = PayrollWindowCumulative(PayrollExactFraction("3100000000", "1"), 3_100_000_000L)).validate(false)
        assertTrue(runCatching { round(false).copy(prior = PayrollWindowCumulative(PayrollExactFraction("3100000001", "1"), 3_100_000_001L)).validate(false) }.isFailure)
        assertTrue(runCatching { round(false).copy(current = round().current.copy(allocatedCents = 100_000_001L)).validate(false) }.isFailure)
        assertTrue(runCatching { round().current.copy(roundingAdjustmentCents = 0).validate() }.isFailure)
    }
    @Test fun componentRoundingDifferenceIsAtMostOneCentAndMatchesRoundingDirection() {
        val negative = round()
        negative.validate(true); negative.copy(rounding = "up").validate(true)
        assertTrue(runCatching { negative.copy(rounding = "down").validate(true) }.isFailure)
        val positive = negative.copy(current = PayrollWindowCurrent(PayrollExactFraction("1", "2"), 0, 1, 1))
        positive.copy(rounding = "down").validate(true); positive.validate(true)
        assertTrue(runCatching { positive.copy(rounding = "up").validate(true) }.isFailure)
        assertTrue(runCatching { positive.copy(current = positive.current.copy(allocatedCents = 2, roundingAdjustmentCents = 2)).validate(true) }.isFailure)
    }
    @Test fun reversalKeepsPositiveOriginalEvidenceAndRequiresExactPayrollIdentity() {
        val row = PayrollWindowRoundingAllocation("reverse", "reversal", "pay", "line", 1, "original", round())
        row.validate("pay", true)
        assertTrue(runCatching { row.copy(payrollId = "other").validate("pay", true) }.isFailure)
        assertTrue(runCatching { row.copy(reversesId = null).validate("pay", true) }.isFailure)
        assertTrue(runCatching { row.copy(kind = "allocation").validate("pay", true) }.isFailure)
    }
    @Test fun listSendsPostingFilterAndExactHistoryDoesNotInheritAnyMonth() = runBlocking {
        PayrollHarness(this).use { h ->
            install(h); h.opened()
            val list = h.requests.first { it.requestUrl!!.queryParameter("view") == "payrolls" }.requestUrl!!
            assertEquals("/api/hr/payroll-windows", list.encodedPath); assertEquals("2026-11", list.queryParameter("postingMonth")); assertNull(list.queryParameter("period")); assertNull(list.queryParameter("coverageMonth"))
            val exact = h.requests.last().requestUrl!!; assertEquals("pay", exact.queryParameter("id")); assertNull(exact.queryParameter("postingMonth"))
            assertEquals("2026-10-16", h.controller.state.value!!.detail!!.windowPeriod!!.startOn)
            assertTrue(h.requests.all { it.method == "GET" })
        }
    }
    @Test fun deferredReferenceCannotProbeDeniedOriginalAndRechecksPermissionBeforeAllowedNavigation() = runBlocking {
        PayrollHarness(this).use { h ->
            val row = PayrollWindowDeferredAllowance("statement", "MEAL", "Synthetic fixed monthly allowance", "occurrence", "2026-10", "payroll_fixed_allowance_waits_month_end", false)
            install(h) { if(it.requestUrl!!.queryParameter("view") == "deferredAllowances") sectionPage(PayrollFixtures.page(listOf(row))) else null }
            h.opened(); h.controller.tab(PayrollTab.DEFERRED)!!.join()
            assertEquals(row, h.controller.state.value!!.deferredAllowances!!.items.single())
            val before = h.requests.size; assertNull(h.controller.openDeferred(row)); assertEquals(before, h.requests.size)
            var allowed = true
            install(h) { if(it.requestUrl!!.queryParameter("view") == "deferredAllowances") sectionPage(PayrollFixtures.page(listOf(row.copy(canOpenRecord = allowed)))) else null }
            h.controller.refresh()!!.join(); val current = h.controller.state.value!!.deferredAllowances!!.items.single(); allowed = false
            h.controller.openDeferred(current)!!.join()
            assertNull(h.controller.state.value!!.quantity); assertNull(h.controller.state.value!!.deferredAllowances)
            assertTrue(h.requests.none { it.requestUrl!!.encodedPath.endsWith("work-quantities") })
        }
    }
    @Test fun deniedRoundingRefreshClearsEveryNewSensitiveSection() = runBlocking {
        PayrollHarness(this).use { h ->
            val row = PayrollWindowRoundingAllocation("allocation", "allocation", "pay", "line", 1, null, round())
            install(h) { if(it.requestUrl!!.queryParameter("view") == "roundingAllocations") sectionPage(PayrollFixtures.page(listOf(row))) else null }
            h.opened(); h.controller.tab(PayrollTab.ROUNDING)!!.join(); assertNotNull(h.controller.state.value!!.roundingAllocations)
            install(h) { if(it.requestUrl!!.queryParameter("view") == "payroll") PayrollFixtures.error(404) else null }
            val task = h.controller.refresh()!!; assertNull(h.controller.state.value!!.roundingAllocations); task.join()
            assertNull(h.controller.state.value!!.detail); assertNull(h.controller.state.value!!.deferredAllowances); assertNull(h.controller.state.value!!.roundingAllocations)
        }
    }
    @Test fun savedWindowLinesRequireExplicitCompleteCurrentShareEvidence() = runBlocking {
        PayrollHarness(this).use { h ->
            val line = PayrollFixtures.line.copy(amountCents = 0, windowRounding = round())
            val good = payrollJson.encodeToJsonElement(line).jsonObject
            val candidates = listOf(JsonObject(good - "windowRounding"), JsonObject(good + ("windowRounding" to JsonNull)), payrollJson.encodeToJsonElement(line.copy(windowRounding = round().copy(naturalMonth = "2026-12")))).map { it.jsonObject }
            for (bad in candidates) {
                install(h) { if(it.requestUrl!!.queryParameter("view") == "lines") sectionPage(PayrollFixtures.page(listOf(bad))) else null }
                h.opened(); h.controller.tab(PayrollTab.LINES)!!.join(); assertNull(h.controller.state.value!!.lines); assertNull(h.controller.state.value!!.detail); assertEquals("invalid_response",h.controller.state.value!!.error)
            }
            install(h) { if(it.requestUrl!!.queryParameter("view") == "lines") sectionPage(PayrollFixtures.page(listOf(line))) else null }
            h.opened(); h.controller.tab(PayrollTab.LINES)!!.join(); assertEquals(0L,h.controller.state.value!!.lines!!.items.single().amountCents)
        }
    }
    @Test fun delayedNewSectionAfterCompanyChangeCannotPublishOldMoney() = runBlocking {
        PayrollHarness(this).use { h ->
            val entered = CountDownLatch(1); val release = CountDownLatch(1)
            install(h) { r -> if(r.requestUrl!!.queryParameter("view") == "roundingAllocations") {
                entered.countDown(); check(release.await(5, TimeUnit.SECONDS))
                sectionPage(PayrollFixtures.page(listOf(PayrollWindowRoundingAllocation("allocation", "allocation", "pay", "line", 1, null, round()))))
            } else null }
            h.opened(); val task = h.controller.tab(PayrollTab.ROUNDING)!!
            try { withContext(Dispatchers.IO) { check(entered.await(5, TimeUnit.SECONDS)) }; h.boot = h.boot.copy(company = h.boot.company!!.copy(id = "new-company")) }
            finally { release.countDown() }
            task.join(); assertNull(h.controller.state.value)
        }
    }
    @Test fun persistedV1UnknownAcknowledgementRecoversThroughV2WithoutAnyPayloadUpgradeOrPost() = runBlocking {
        PayrollHarness(this).use { h ->
            val identity = PayrollSessionIdentity.from(h.api.server.toString(), h.boot)!!
            val old = PendingPayrollAcknowledgement(identity, "pay", "pub", 3, "old-unchanged-request-key", 123)
            val original = old.payload(); h.journal.write(old)
            install(h) { r -> when(r.requestUrl!!.queryParameter("view")) {
                "receipt" -> PayrollFixtures.ok(PayrollMutationResult("acknowledgement", "ack", 1, "pay", null))
                "payroll" -> PayrollFixtures.error(404)
                else -> null
            } }
            h.loaded(); assertEquals(old, h.controller.state.value!!.pending); h.controller.recover()!!.join()
            assertTrue(h.journal.rows.isEmpty()); assertEquals(original, old.payload()); assertTrue(h.requests.none { it.method == "POST" })
            assertEquals("payroll_ack_committed", h.controller.state.value!!.message); assertNull(h.controller.state.value!!.detail)
            assertEquals(old.requestKey, h.requests.first { it.requestUrl!!.queryParameter("view") == "receipt" }.requestUrl!!.queryParameter("requestKey"))
        }
    }
}
