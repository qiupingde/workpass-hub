package com.workpasshub.android

import com.workpasshub.android.data.*
import com.workpasshub.android.data.payroll.*
import com.workpasshub.android.ui.payroll.*
import kotlinx.coroutines.*
import kotlinx.serialization.json.*
import okhttp3.mockwebserver.MockResponse
import org.junit.Assert.*
import org.junit.Test

class PayrollAdjustmentTest {
    @Test fun managementCumulativeRoundingValuationMayBeSignedWithoutNegativeCash() {
        val line = AdjustmentFixtures.line.copy(beforeCents = 1, targetCents = -1)
        line.validate(false)
        assertTrue(runCatching { line.validate(true) }.isFailure)
        assertTrue(runCatching { line.copy(targetCents = -100_000_001).validate(false) }.isFailure)
        assertTrue(runCatching { line.copy(effect = line.effect.copy(amountCents = -2)).validate(false) }.isFailure)
    }
    @Test fun newContractRequiresFrozenTimezoneWithoutDefaultingToDeviceZone() {
        val d = AdjustmentFixtures.detail.copy(timezone = "America/New_York"); d.validate("case", "person", "mine")
        assertTrue(runCatching { d.copy(timezone = "Invented/Zone").validate("case", "person", "mine") }.isFailure)
        val wire = payrollJson.encodeToJsonElement(d).jsonObject
        assertTrue(runCatching { payrollJson.decodeFromJsonElement<AdjustmentDetail>(JsonObject(wire - "timezone")) }.isFailure)
    }
    @Test fun partialEffectiveDateKeepsAllExactRateSegmentsAndRejectsOverlappingEvidence() {
        val old = AdjustmentFixtures.rate.copy(minorUnits = 100000)
        val line = AdjustmentFixtures.line.copy(actualDates = listOf("2026-11-01", "2026-11-02"), quantity = PayrollExactFraction("3", "2"), rate = null,
            rateSegments = listOf(AdjustmentRateSegment(listOf("2026-11-01"), PayrollExactFraction("1", "2"), old), AdjustmentRateSegment(listOf("2026-11-02"), PayrollExactFraction("1", "1"), AdjustmentFixtures.rate)))
        line.validate(true)
        assertTrue(runCatching { line.copy(rate = old).validate(true) }.isFailure)
        assertTrue(runCatching { line.copy(quantity = PayrollExactFraction("2", "1")).validate(true) }.isFailure)
        assertTrue(runCatching { line.copy(rateSegments = line.rateSegments + line.rateSegments.first()).validate(true) }.isFailure)
    }
    @Test fun signedEffectIsDirectionWithNonnegativeMagnitudeAndZeroMeansNone() {
        listOf(AdjustmentFixtures.effect, AdjustmentFixtures.effect.copy(direction = "recoverable"), AdjustmentEffect("none", 0, "SGD")).forEach { it.validate() }
        listOf(AdjustmentFixtures.effect.copy(amountCents = -1), AdjustmentFixtures.effect.copy(direction = "none"), AdjustmentFixtures.effect.copy(direction = "payable", amountCents = 0), AdjustmentFixtures.effect.copy(currency = "USD")).forEach { assertTrue(runCatching { it.validate() }.isFailure) }
    }
    @Test fun negativeTargetAndNetCashRemainValidWithoutNegativePayment() {
        val value = AdjustmentFixtures.settlement.copy(earnedCents = 700, settledAdvanceCents = 800, targetNetCents = -100, paidCents = 200, returnedCents = 300, netCashCents = -100, payableCents = 0, availableToPayCents = 0)
        value.validate(true)
        assertTrue(runCatching { value.copy(paidCents = -200).validate(true) }.isFailure)
        assertTrue(runCatching { value.copy(targetNetCents = 0).validate(true) }.isFailure)
    }
    @Test fun unavailableCannotContainZeroFallbackVersionOrFinanceCapability() {
        val value = AdjustmentFixtures.unavailable; value.validate(true)
        listOf(value.copy(payableCents = 0), value.copy(version = 0), value.copy(canRecordReturn = true), value.copy(earnedCents = 120000)).forEach { assertTrue(runCatching { it.validate(true) }.isFailure) }
        assertTrue(runCatching { AdjustmentFixtures.settlement.copy(payableCents = 10000, recoverableCents = 1).validate(true) }.isFailure)
    }
    @Test fun employeeRejectsAnotherPersonDraftUnpublishedAndPrivateValuationFields() {
        val d = AdjustmentFixtures.detail; d.validate("case", "person", "mine")
        listOf(d.copy(person = d.person.copy(id = "other")), d.copy(status = "draft"), d.copy(publication = null), d.copy(intent = buildJsonObject {}), d.copy(managementReason = "secret"), d.copy(sourceFingerprint = "private"), d.copy(canApprove = true), d.copy(payablePayroll = AdjustmentPayableReference("hidden", 1, 0, 0))).forEach { assertTrue(runCatching { it.validate("case", "person", "mine") }.isFailure) }
        assertTrue(runCatching { AdjustmentFixtures.line.copy(beforeCents = 1).validate(true) }.isFailure)
    }
    @Test fun readOnlyListAndExactDetailUseIndependentEndpointAndNoImplicitAck() = runBlocking {
        AdjustmentHarness(this).use { h -> h.opened(); assertEquals(20000L, h.controller.state.value!!.detail!!.effect.amountCents)
            val exact = h.requests.last().requestUrl!!; assertEquals("/api/hr/payroll-adjustments", exact.encodedPath); assertEquals("case", exact.queryParameter("view")); assertEquals("case", exact.queryParameter("id")); assertNull(exact.queryParameter("postingMonth")); assertTrue(h.requests.all { it.method == "GET" }); assertTrue(h.journal.rows.isEmpty())
        }
    }
    @Test fun financeScopeStaysReadOnlyAndCannotUseEmployeeAck() = runBlocking {
        AdjustmentHarness(this).use { h -> h.boot = PayrollFixtures.boot(role = "finance"); h.config = h.config.copy(canReadManagement = true)
            h.detail = h.detail.copy(sourceFingerprint = "source", intentFingerprint = "intent", managementReason = "Authorized reason", canApprove = true)
            h.opened(); assertEquals("management", h.controller.state.value!!.scope); assertNull(h.controller.acknowledge()); assertTrue(h.requests.all { it.method == "GET" })
        }
    }
    @Test fun employeeCannotRequestCashReturnHistoryOrManagementScope() = runBlocking {
        AdjustmentHarness(this).use { h -> h.opened(); val count = h.requests.size; assertNull(h.controller.tab(AdjustmentTab.CASH_RETURNS)); assertEquals(count, h.requests.size)
            h.controller.list(scope = "management")!!.join(); assertNull(h.controller.state.value!!.records); assertEquals("invalid_response", h.controller.state.value!!.error)
        }
    }
    @Test fun paginationRetractsToLastAuthorizedPageWithoutRetainingPreviousMoney() = runBlocking {
        AdjustmentHarness(this).use { h -> h.loaded(); h.custom = { req -> if(req.requestUrl!!.queryParameter("view") == "cases") {
                val n = req.requestUrl!!.queryParameter("page")!!.toInt(); AdjustmentFixtures.ok(PayrollFixtures.page(if(n == 1) listOf(h.summary) else emptyList(), n, 1))
            } else null }
            h.controller.list(2)!!.join(); assertEquals(1, h.controller.state.value!!.records!!.page)
            assertEquals(listOf("2", "1"), h.requests.filter { it.requestUrl!!.queryParameter("view") == "cases" }.takeLast(2).map { it.requestUrl!!.queryParameter("page") })
        }
    }
    @Test fun permissionAndNetworkErrorsClearPriorFinancialData() = runBlocking {
        AdjustmentHarness(this).use { h -> for(code in listOf(403, 404, 503)) {
            h.custom = null; h.opened(); h.controller.tab(AdjustmentTab.LINES)!!.join(); assertNotNull(h.controller.state.value!!.lines)
            h.custom = { if(it.requestUrl!!.queryParameter("view") == "case") AdjustmentFixtures.error(code) else null }
            val job = h.controller.refresh()!!; assertNull(h.controller.state.value!!.detail); assertNull(h.controller.state.value!!.lines); job.join()
            assertNull(h.controller.state.value!!.detail); assertFalse(h.controller.state.value!!.error.orEmpty().contains("private"))
        } }
    }
    @Test fun originalLinkIsRereadAndCannotOpenAfterWithdrawalOfPermission() = runBlocking {
        AdjustmentHarness(this).use { h -> h.opened(); h.detail = h.detail.copy(originalPayroll = null); h.controller.openOriginal()!!.join(); assertTrue(h.originals.isEmpty()); assertNull(h.controller.state.value!!.detail)
            h.detail = AdjustmentFixtures.detail; h.opened(); h.controller.openOriginal()!!.join(); assertEquals(listOf(Triple("pay", "mine", "2026-12")), h.originals); assertEquals(AdjustmentView.ORIGINAL, h.controller.state.value!!.view)
        }
    }
    @Test fun linesAndSourcesBindExactCalculationAndRejectConcurrentRefresh() = runBlocking {
        AdjustmentHarness(this).use { h -> h.opened(); h.controller.tab(AdjustmentTab.LINES)!!.join()
            assertEquals("calc", h.requests.last().requestUrl!!.queryParameter("calculationId"))
            h.custom = { if(it.requestUrl!!.queryParameter("view") == "sources") AdjustmentFixtures.error(409) else null }
            h.controller.tab(AdjustmentTab.SOURCES)!!.join(); assertEquals("calc", h.requests.last().requestUrl!!.queryParameter("calculationId")); assertNull(h.controller.state.value!!.detail); assertNull(h.controller.state.value!!.sources); assertEquals("payroll_changed", h.controller.state.value!!.error)
        }
    }
    @Test fun onlyManagementCanFollowCurrentlyAuthorizedPayableRecord() = runBlocking {
        AdjustmentHarness(this).use { h -> h.opened(); assertNull(h.controller.openPayable()); assertTrue(h.originals.isEmpty())
            h.boot = PayrollFixtures.boot(role = "finance"); h.config = h.config.copy(canReadManagement = true)
            h.detail = h.detail.copy(sourceFingerprint = "source", intentFingerprint = "intent", payablePayroll = AdjustmentPayableReference("adjustment-payable", 3, 10000, 0))
            h.opened(); h.controller.openPayable()!!.join(); assertEquals(listOf(Triple("adjustment-payable", "management", "2026-12")), h.originals)
        }
    }
    @Test fun ackUsesPublicationMutationVersionAndExactContentHashAsDifferentFields() = runBlocking {
        AdjustmentHarness(this).use { h -> h.opened(); h.custom = { if(it.method == "POST") AdjustmentFixtures.error(503) else null }; h.controller.acknowledge()!!.join()
            val pending = h.journal.rows.values.single(); val body = payrollJson.parseToJsonElement(h.requests.last().body.readUtf8()).jsonObject
            assertEquals("acknowledge", body["action"]!!.jsonPrimitive.content); assertEquals(pending.payload(), body["data"])
            assertEquals(5, pending.publicationVersion); assertEquals("content-hash-exact", pending.contentVersion); assertNull(h.controller.state.value!!.detail)
            assertFalse(body.toString().contains("amountCents")); assertEquals(pending, h.controller.state.value!!.pending)
        }
    }
    @Test fun missingReceiptRetryRefusedForChangedCaseClearsOnlyThatExactRequest() = runBlocking {
        for (refusal in listOf(400, 404, 409, 422)) AdjustmentHarness(this).use { h -> h.opened(); h.custom = { if(it.method == "POST") AdjustmentFixtures.error(503) else null }; h.controller.acknowledge()!!.join()
            val original = h.journal.rows.values.single(); h.controller.recover()!!.join(); assertTrue(h.controller.state.value!!.receiptMissing)
            h.custom = { if(it.method == "POST") AdjustmentFixtures.error(refusal) else null }; h.controller.retryOriginal()!!.join()
            assertEquals(original.payload(), payrollJson.parseToJsonElement(h.requests.last().body.readUtf8()).jsonObject["data"])
            // The server replays a committed key first, so this refusal proves the original never committed.
            assertTrue(h.journal.rows.isEmpty()); assertNull(h.controller.state.value!!.pending)
            h.controller.clear(); h.custom = { if(it.method == "POST") AdjustmentFixtures.error(503) else null }; h.opened(); assertNull(h.controller.state.value!!.pending)
            h.controller.acknowledge()!!.join(); assertNotEquals(original.requestKey, h.journal.rows.values.single().requestKey)
        }
    }
    @Test fun firstAcknowledgementOfUnreadableCaseClearsItsJournal() = runBlocking {
        AdjustmentHarness(this).use { h -> h.opened(); h.custom = { if(it.method == "POST") AdjustmentFixtures.error(404) else null }; h.controller.acknowledge()!!.join(); assertTrue(h.journal.rows.isEmpty()); assertNull(h.controller.state.value!!.pending) }
    }
    @Test fun unknownForbiddenRetryHidesPendingOnScreenButPreservesEncryptedIntent() = runBlocking {
        AdjustmentHarness(this).use { h -> h.opened(); h.custom = { if(it.method == "POST") AdjustmentFixtures.error(503) else null }; h.controller.acknowledge()!!.join()
            val original = h.journal.rows.values.single(); h.controller.recover()!!.join(); h.custom = { if(it.method == "POST") AdjustmentFixtures.error(403) else null }; h.controller.retryOriginal()!!.join()
            assertNull(h.controller.state.value!!.pending); assertNull(h.controller.state.value!!.detail); assertEquals(original, h.journal.rows.values.single())
            h.custom = null; h.controller.refresh()!!.join(); assertEquals(original, h.controller.state.value!!.pending)
        }
    }
    @Test fun knownReceiptSurvivesLaterHiddenDetailAndClearsOnlyExactOriginalIntent() = runBlocking {
        AdjustmentHarness(this).use { h -> h.opened(); h.custom = { if(it.method == "POST") AdjustmentFixtures.error(503) else null }; h.controller.acknowledge()!!.join()
            val original = h.journal.rows.values.single(); h.custom = { req -> when(req.requestUrl!!.queryParameter("view")) {
                "receipt" -> AdjustmentFixtures.ok(AdjustmentMutationResult("acknowledgement", "ack", 1, "case"))
                "case" -> AdjustmentFixtures.error(404)
                else -> null
            } }
            h.controller.recover()!!.join(); assertTrue(h.journal.rows.isEmpty()); assertNull(h.controller.state.value!!.detail); assertEquals("payroll_ack_committed", h.controller.state.value!!.message)
            val receipt = h.requests.first { it.requestUrl!!.queryParameter("view") == "receipt" }.requestUrl!!; assertEquals(original.requestKey, receipt.queryParameter("idempotencyKey"))
        }
    }
    @Test fun wrongCaseReceiptCannotClearOriginalUnknownIntent() = runBlocking {
        AdjustmentHarness(this).use { h -> h.opened(); h.custom = { if(it.method == "POST") AdjustmentFixtures.error(503) else null }; h.controller.acknowledge()!!.join(); val original = h.journal.rows.values.single()
            h.custom = { if(it.requestUrl!!.queryParameter("view") == "receipt") AdjustmentFixtures.ok(AdjustmentMutationResult("acknowledgement", "ack", 1, "other")) else null }
            h.controller.recover()!!.join(); assertEquals(original, h.journal.rows.values.single()); assertEquals("invalid_response", h.controller.state.value!!.error)
        }
    }
}
