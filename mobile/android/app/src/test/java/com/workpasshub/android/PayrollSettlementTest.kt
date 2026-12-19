package com.workpasshub.android

import com.workpasshub.android.data.*
import com.workpasshub.android.data.payroll.*
import com.workpasshub.android.ui.payroll.*
import kotlinx.coroutines.*
import kotlinx.serialization.json.*
import okhttp3.mockwebserver.MockResponse
import org.junit.Assert.*
import org.junit.Test
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

class PayrollSettlementTest {
    @Test fun publishedMineUsesExactIdAndImmutableContentVersionWithoutImplicitAcknowledgement() = runBlocking {
        PayrollHarness(this).use { h ->
            h.opened()
            val s = h.controller.state.value!!
            assertEquals(9400L, s.detail!!.totals.netCents)
            assertEquals(9, s.detail.publication!!.version)
            assertEquals(3, s.detail.publication.contentVersion)
            assertEquals("Saved employee", s.detail.frozenIdentity!!.personName)
            val exact = h.requests.last()
            assertEquals("/api/hr/payroll-windows", exact.requestUrl!!.encodedPath)
            assertEquals("mine", exact.requestUrl!!.queryParameter("scope")); assertEquals("pay", exact.requestUrl!!.queryParameter("id"))
            assertNull(exact.requestUrl!!.queryParameter("month")); assertNull(exact.requestUrl!!.queryParameter("period"))
            assertTrue(h.requests.all { it.method == "GET" }); assertTrue(h.journal.rows.isEmpty())
        }
    }
    @Test fun managementScopeRemainsExplicitWhileAnEmployeeCannotSelectIt() = runBlocking {
        PayrollHarness(this).use { h ->
            h.boot = PayrollFixtures.boot(role = "finance"); h.config = h.config.copy(canReadManagement = true)
            h.summary = h.summary.copy(personId = "authorized-other")
            h.loaded(); assertEquals("management", h.controller.state.value!!.scope)
            assertEquals("authorized-other", h.controller.state.value!!.records!!.items.single().personId)
            h.boot = PayrollFixtures.boot(); h.config = h.config.copy(canReadManagement = false); h.summary = PayrollFixtures.summary()
            h.loaded(); val before = h.requests.count { it.requestUrl!!.queryParameter("view") == "payrolls" }
            h.controller.list(scope = "management")!!.join()
            assertNull(h.controller.state.value!!.records); assertEquals("invalid_response", h.controller.state.value!!.error)
            assertEquals(before, h.requests.count { it.requestUrl!!.queryParameter("view") == "payrolls" })
        }
    }
    @Test fun employeeRejectsForeignUnpublishedAndDraftRowsInsteadOfShowingAmounts() = runBlocking {
        PayrollHarness(this).use { h ->
            val bad = listOf(h.summary.copy(personId = "other"), h.summary.copy(publicationStatus = "unpublished", publicationId = null), h.summary.copy(status = "draft"))
            for (row in bad) { h.summary = row; h.controller.open("2026-11")!!.join(); assertNull(h.controller.state.value!!.records); assertEquals("invalid_response", h.controller.state.value!!.error) }
        }
    }
    @Test fun voidPublishedHistoryIsNonPayableAndCannotAcknowledge() = runBlocking {
        PayrollHarness(this).use { h ->
            h.summary = h.summary.copy(status = "void")
            h.detail = h.detail.copy(status = "void", currentPayment = h.detail.currentPayment.copy(status = "not_payable", outstandingCents = 0, availableToPayCents = 0), publication = h.detail.publication!!.copy(canAcknowledge = false))
            h.opened(); assertEquals(9400L, h.controller.state.value!!.detail!!.totals.netCents)
            assertNull(h.controller.state.value!!.detail!!.currentPayment.outstandingCents)
            assertNull(h.controller.acknowledge()); assertTrue(h.requests.all { it.method == "GET" })
        }
    }
    @Test fun legacyManualKeepsServerNetWithoutInventingQuantityOrPublication() {
        val summary = PayrollFixtures.summary(mode = "legacy_manual").copy(totals = PayrollFixtures.total.copy(netCents = 9500))
        summary.validate("person", "mine")
        val line = PayrollFixtures.line.copy(kind = "legacy_manual", category = "legacy_manual", quantity = null, rate = null, unit = null, rounding = null, exactMinorUnits = null, actualDates = emptyList(), sourceCount = 0)
        line.validate(true)
        assertEquals(9500L, summary.totals.netCents)
        assertTrue(runCatching { line.copy(quantity = PayrollExactFraction("0", "1")).validate(true) }.isFailure)
        assertTrue(runCatching { summary.copy(status = "void").validate("person", "mine") }.isFailure)
    }
    @Test fun exactFractionsDoNotPassThroughFloatingPointAndTypedLeaveDoesNotConvertDays() {
        val huge = "9".repeat(80)
        assertEquals("$huge/2", PayrollExactFraction(huge, "2").exact())
        assertEquals("1", PayrollExactFraction("3", "3").exact())
        assertTrue(runCatching { PayrollExactFraction("1", "0").validate() }.isFailure)
        val day = PayrollLeaveBalance("policy", "Synthetic day balance", "entitlement_lots", accountId = "account", year = null, unit = "day", ticksPerUnit = 2, grantedTicks = 7, reservedTicks = 1, usedTicks = 2, availableTicks = 4, accrualDueTicks = 3, includedInAvailable = true, accountVersion = 1, expiredTicks = 0, revokedTicks = 0, transferredOutTicks = 0, futureTicks = 0, dueExpiryTicks = 0, settlementDueYears = emptyList())
        day.validate(); assertEquals(4L, day.availableTicks); assertEquals("day", day.unit)
        assertTrue(runCatching { day.copy(unit = "minute").validate() }.isFailure)
    }
    @Test fun employeePrivateFieldsAndMutableVersionAcknowledgementAreRejected() {
        assertTrue(runCatching { PayrollFixtures.detail.copy(managementNote = "private").validate("pay", "person", "mine") }.isFailure)
        assertTrue(runCatching { PayrollFixtures.detail.copy(publication = null).validate("pay", "person", "mine") }.isFailure)
        assertTrue(runCatching { PayrollFixtures.detail.copy(publication = PayrollFixtures.detail.publication!!.copy(status = "withdrawn", withdrawnAt = 5, canAcknowledge = false)).validate("pay", "person", "mine") }.isFailure)
        val ack = PayrollAcknowledgement("ack", "pub", 9, 4, "read_only")
        assertTrue(runCatching { PayrollFixtures.detail.publication!!.copy(acknowledgement = ack).validate("pay") }.isFailure)
        PayrollFixtures.detail.publication!!.copy(acknowledgement = ack.copy(publicationVersion = 3)).validate("pay")
        assertTrue(runCatching { PayrollFixtures.line.copy(managementReason = "private").validate(true) }.isFailure)
    }
    @Test fun sectionRejectsOldServerAndSendsPublicationBinding() = runBlocking {
        PayrollHarness(this).use { h ->
            h.opened()
            h.custom = { request ->
                if (request.requestUrl!!.queryParameter("view") == "lines") {
                    val page = PayrollFixtures.v4Page(PayrollFixtures.page(listOf(PayrollFixtures.line)))
                    PayrollFixtures.ok(kotlinx.serialization.json.JsonObject(page - "sectionReadStamp"))
                } else null
            }
            h.controller.tab(PayrollTab.LINES)!!.join()
            val request = h.requests.last().requestUrl!!
            assertEquals("pub", request.queryParameter("expectedPublicationId"))
            assertEquals("3", request.queryParameter("expectedPublicationContentVersion"))
            assertNull(h.controller.state.value!!.lines)
            assertEquals("payroll_upgrade_required", h.controller.state.value!!.error)
        }
    }
    @Test fun forbiddenUnavailableAndTransportFailuresClearAllSensitiveReadPages() = runBlocking {
        PayrollHarness(this).use { h ->
            for (status in listOf(403, 404, 503)) {
                h.custom = null; h.opened(); h.controller.tab(PayrollTab.LINES)!!.join(); assertNotNull(h.controller.state.value!!.lines)
                h.custom = { if (it.requestUrl!!.queryParameter("view") == "payroll") PayrollFixtures.error(status) else null }
                val job = h.controller.refresh()!!
                assertNull(h.controller.state.value!!.detail); assertNull(h.controller.state.value!!.lines)
                job.join(); val s = h.controller.state.value!!
                assertNull(s.detail); assertNull(s.lines); assertNull(s.sources); assertNull(s.records)
                assertFalse(s.error.orEmpty().contains("private")); assertTrue(h.requests.none { it.requestUrl!!.encodedPath.contains("payslip") || it.requestUrl!!.encodedPath.endsWith("mobile/payrolls") })
            }
        }
    }
    @Test fun lateResponseAfterPersonRebindCannotWriteBackOrExposeJournal() = runBlocking {
        PayrollHarness(this).use { h ->
            h.loaded(); val entered = CountDownLatch(1); val release = CountDownLatch(1)
            h.custom = { request -> if(request.requestUrl!!.queryParameter("view") == "payroll") { entered.countDown(); check(release.await(5, TimeUnit.SECONDS)); PayrollFixtures.ok(h.detail) } else null }
            val job = h.controller.openSummary(h.controller.state.value!!.records!!.items.single())!!
            try { withContext(Dispatchers.IO) { check(entered.await(5, TimeUnit.SECONDS)) }; h.boot = PayrollFixtures.boot(person = "rebound-person") }
            finally { release.countDown() }
            job.join(); assertNull(h.controller.state.value); assertEquals(0, h.expired)
        }
    }
    @Test fun preciseSourceRequiresCurrentCanOpenAndDoesNotGuessLeaveScope() = runBlocking {
        PayrollHarness(this).use { h ->
            h.opened()
            val restricted = PayrollFixtures.source.copy(reference = PayrollFixtures.source.reference.copy(canOpenRecord = false))
            h.custom = { if(it.requestUrl!!.queryParameter("view") == "sources") PayrollFixtures.ok(PayrollFixtures.v4Page(PayrollFixtures.page(listOf(restricted)))) else null }
            h.controller.tab(PayrollTab.SOURCES)!!.join(); val count = h.requests.size
            assertNull(h.controller.openRelated(restricted)); assertEquals(count, h.requests.size)
            val leave = restricted.copy(reference = restricted.reference.copy(kind = "leave", canOpenRecord = true))
            h.custom = { if(it.requestUrl!!.queryParameter("view") == "sources") PayrollFixtures.ok(PayrollFixtures.v4Page(PayrollFixtures.page(listOf(leave)))) else null }
            h.controller.tab(PayrollTab.SOURCES)!!.join(); assertNull(h.controller.openRelated(leave))
        }
    }
    @Test fun paginationShrinksToLastValidPageAndKeepsNoPreviousSensitiveRowsOnFailure() = runBlocking {
        PayrollHarness(this).use { h ->
            h.loaded(); h.custom = { r -> if(r.requestUrl!!.queryParameter("view") == "payrolls") { val p = r.requestUrl!!.queryParameter("page")!!.toInt(); PayrollFixtures.ok(PayrollFixtures.v4Page(PayrollFixtures.page(if(p == 2) emptyList() else listOf(PayrollFixtures.v4Summary(h.summary)), p, 1), true)) } else null }
            h.controller.list(2)!!.join(); assertEquals(1, h.controller.state.value!!.records!!.page)
            assertEquals(listOf("2", "1"), h.requests.takeLast(2).map { it.requestUrl!!.queryParameter("page") })
            h.custom = { r -> if(r.requestUrl!!.queryParameter("view") == "payrolls") PayrollFixtures.error(403) else null }
            h.controller.list(2)!!.join(); assertNull(h.controller.state.value!!.records)
        }
    }
    @Test fun unknownAcknowledgementUsesOriginalContentVersionKeyAndBodyThroughRejectedReplay() = runBlocking {
        for (refusal in listOf(400, 404, 409, 422)) PayrollHarness(this).use { h ->
            h.opened(); var sends = 0
            h.custom = { r -> when {
                r.method == "POST" -> { sends++; PayrollFixtures.error(if(sends == 1) 503 else refusal) }
                r.requestUrl!!.queryParameter("view") == "receipt" -> PayrollFixtures.error(404)
                else -> null
            } }
            h.controller.acknowledge()!!.join(); val original = h.journal.rows.values.single(); assertEquals(3, original.publicationVersion)
            h.controller.recover()!!.join(); assertTrue(h.controller.state.value!!.receiptMissing)
            // The server replays a committed key first, so refusing this exact key proves it never committed.
            h.controller.retryOriginal()!!.join(); assertTrue(h.journal.rows.isEmpty()); assertNull(h.controller.state.value!!.pending)
            val bodies = h.requests.filter { it.method == "POST" }.map { it.body.clone().readUtf8() }
            assertEquals(2, bodies.size); assertEquals(bodies[0], bodies[1])
            val payload = payrollJson.parseToJsonElement(bodies[0]).jsonObject
            assertEquals("acknowledge", payload["action"]!!.jsonPrimitive.content)
            assertEquals(setOf("publicationId", "publicationVersion", "acknowledgedRead", "idempotencyKey"), payload["data"]!!.jsonObject.keys)
            // A later acknowledgement is no longer blocked and uses a new request key.
            h.controller.clear(); h.custom = { r -> if(r.method == "POST") PayrollFixtures.error(503) else null }
            h.opened(); assertNull(h.controller.state.value!!.pending); h.controller.acknowledge()!!.join()
            assertNotEquals(original.requestKey, h.journal.rows.values.single().requestKey)
        }
    }
    @Test fun unknownRetryWithUnknownOutcomeKeepsOriginalAcrossReopenUntilReceiptIsKnown() = runBlocking {
        PayrollHarness(this).use { h ->
            h.opened(); var receiptKnown = false
            h.custom = { r -> when {
                r.method == "POST" -> PayrollFixtures.error(503)
                r.requestUrl!!.queryParameter("view") == "receipt" -> if(receiptKnown) PayrollFixtures.ok(PayrollMutationResult("acknowledgement", "ack", 1, "pay", null)) else PayrollFixtures.error(404)
                else -> null
            } }
            h.controller.acknowledge()!!.join(); val original = h.journal.rows.values.single()
            h.controller.recover()!!.join(); h.controller.retryOriginal()!!.join(); assertEquals(original, h.journal.rows.values.single())
            h.controller.clear(); h.controller.open("2026-11")!!.join(); assertEquals(original, h.controller.state.value!!.pending)
            receiptKnown = true; h.custom = { r -> if(r.requestUrl!!.queryParameter("view") == "receipt") PayrollFixtures.ok(PayrollMutationResult("acknowledgement", "ack", 1, "pay", null)) else if(r.requestUrl!!.queryParameter("view") == "payroll") PayrollFixtures.error(404) else null }
            h.controller.recover()!!.join(); assertTrue(h.journal.rows.isEmpty()); assertEquals("payroll_ack_committed", h.controller.state.value!!.message); assertNull(h.controller.state.value!!.detail)
            assertEquals(2, h.requests.count { it.method == "POST" })
        }
    }
    @Test fun firstAcknowledgementOfWithdrawnPublicationClearsItsJournal() = runBlocking {
        PayrollHarness(this).use { h -> h.opened(); h.custom = { if(it.method == "POST") PayrollFixtures.error(404) else null }; h.controller.acknowledge()!!.join(); assertTrue(h.journal.rows.isEmpty()); assertNull(h.controller.state.value!!.pending) }
    }
    @Test fun forbiddenRetryCannotProveNoCommitAndKeepsOriginal() = runBlocking {
        PayrollHarness(this).use { h ->
            h.opened(); h.custom = { r -> when { r.method == "POST" -> PayrollFixtures.error(503); r.requestUrl!!.queryParameter("view") == "receipt" -> PayrollFixtures.error(404); else -> null } }
            h.controller.acknowledge()!!.join(); val original = h.journal.rows.values.single(); h.controller.recover()!!.join()
            h.custom = { r -> if(r.method == "POST") PayrollFixtures.error(403) else null }; h.controller.retryOriginal()!!.join()
            assertEquals(original, h.journal.rows.values.single())
        }
    }
    @Test fun knownFirstAtomicRefusalClearsOnlyItsOwnAcknowledgement() = runBlocking {
        PayrollHarness(this).use { h -> h.opened(); h.custom = { if(it.method == "POST") PayrollFixtures.error(409) else null }; h.controller.acknowledge()!!.join(); assertTrue(h.journal.rows.isEmpty()); assertNull(h.controller.state.value!!.pending) }
    }
    @Test fun unknownForbiddenHidesButPreservesRequestAcrossIdentityRestore() = runBlocking {
        PayrollHarness(this).use { h ->
            h.opened(); h.custom = { if(it.method == "POST") PayrollFixtures.error(503) else null }; h.controller.acknowledge()!!.join(); val original = h.journal.rows.values.single()
            h.custom = { if(it.requestUrl!!.queryParameter("view") == "receipt") PayrollFixtures.error(403) else null }; h.controller.recover()!!.join()
            assertNull(h.controller.state.value!!.pending); assertEquals(original, h.journal.rows.values.single())
            h.boot = h.boot.copy(user = User("other-user")); h.controller.open("2026-11")!!.join(); assertNull(h.controller.state.value!!.pending)
            h.boot = h.boot.copy(user = User("user")); h.controller.open("2026-11")!!.join(); assertEquals(original, h.controller.state.value!!.pending)
        }
    }
    @Test fun malformedAcknowledgementReceiptNeverClearsOriginalOrAssumesSuccess() = runBlocking {
        PayrollHarness(this).use { h ->
            h.opened(); h.custom = { if(it.method == "POST") PayrollFixtures.ok(PayrollMutationResult("acknowledgement", "ack", 1, "other-pay", null)) else null }
            h.controller.acknowledge()!!.join(); assertEquals(1, h.journal.rows.size); assertNull(h.controller.state.value!!.message); assertEquals("invalid_response", h.controller.state.value!!.error)
        }
    }
    @Test fun allIdentityDimensionsChangeJournalScopeAndPayloadContainsNoFinancialData() {
        val id = PayrollSessionIdentity.from("https://synthetic.test/", PayrollFixtures.boot())!!
        val variants = listOf(id.copy(server = "https://other.test/"), id.copy(userId = "u2"), id.copy(companyId = "c2"), id.copy(membershipId = "m2"), id.copy(personId = "p2"), id.copy(role = "hr"), id.copy(permissions = listOf("self.read", "finance.read")), id.copy(canReadPayroll = false), id.copy(canReadOwnPayroll = true))
        assertEquals(10, (listOf(id) + variants).map { it.scope }.distinct().size)
        val pending = PendingPayrollAcknowledgement(id, "pay", "pub", 3, "synthetic-key", 1)
        val payload = payrollJson.encodeToJsonElement(pending).toString()
        assertFalse(payload.contains("netCents")); assertFalse(payload.contains("password")); assertFalse(payload.contains("cookie"))
    }
    @Test fun frozenLeavePolicyTranslationsDecodeAndFallbackForOldSnapshots() {
        val balance = PayrollLeaveBalance("annual", "Annual leave", "legacy_aggregate", balanceId = "balance", accountId = null, year = 2030,
            unit = "minute", ticksPerUnit = 1, grantedTicks = 1440, reservedTicks = 0, usedTicks = 480, availableTicks = 960,
            accrualDueTicks = null, includedInAvailable = true, accruedTicks = 0, adjustedTicks = 0,
            policyNameTranslations = mapOf("zh" to "年假", "bn" to "বার্ষিক ছুটি"))
        balance.validate()
        val wire = payrollJson.encodeToJsonElement(balance).jsonObject
        val decoded = payrollJson.decodeFromJsonElement<PayrollLeaveBalance>(wire)
        assertEquals("年假", payrollLeavePolicyName(decoded.policyName, decoded.policyKey, decoded.policyNameTranslations, "zh-SG"))
        assertEquals("বার্ষিক ছুটি", payrollLeavePolicyName(decoded.policyName, decoded.policyKey, decoded.policyNameTranslations, "bn"))
        assertEquals("Annual leave", payrollLeavePolicyName(decoded.policyName, decoded.policyKey, decoded.policyNameTranslations, "ta"))
        val old = payrollJson.decodeFromJsonElement<PayrollLeaveBalance>(JsonObject(wire - "policyNameTranslations"))
        assertTrue(old.policyNameTranslations.isEmpty()); old.validate()
        assertEquals("Annual leave", payrollLeavePolicyName(old.policyName, old.policyKey, old.policyNameTranslations, "zh"))
        assertThrows(IllegalArgumentException::class.java) { balance.copy(policyNameTranslations = mapOf("invalid" to "bad")).validate() }
    }
    @Test fun unknownUnpostedAccrualDoesNotEraseKnownPostedBalanceOrBecomeZero() {
        val legacy = PayrollLeaveBalance("legacy", "Legacy leave", "legacy_aggregate", balanceId = "balance", accountId = null, year = 2026,
            unit = "minute", ticksPerUnit = 1, grantedTicks = 600, reservedTicks = 20, usedTicks = 40, availableTicks = 540,
            accrualDueTicks = null, includedInAvailable = true, accruedTicks = 0, adjustedTicks = 0, availableIncludingAccrualDueTicks = null, accrualDueIssueCode = "safe_accrual_issue")
        legacy.validate()
        val wire = payrollJson.encodeToJsonElement(legacy)
        val roundTrip = payrollJson.decodeFromJsonElement<PayrollLeaveBalance>(wire)
        assertNull(roundTrip.accrualDueTicks); assertEquals(540L, roundTrip.availableTicks); assertNull(roundTrip.availableIncludingAccrualDueTicks)
        assertEquals(JsonNull, wire.jsonObject["accrualDueTicks"])
    }
    @Test fun firstConfirmedAcknowledgementClearsJournalAndRereadsCurrentDetail() = runBlocking {
        PayrollHarness(this).use { h ->
            h.opened(); h.custom = { r -> if(r.method == "POST") {
                h.detail = h.detail.copy(acknowledgedAt = 500, publication = h.detail.publication!!.copy(canAcknowledge = false, acknowledgement = PayrollAcknowledgement("ack", "pub", 3, 500, "read_only")))
                PayrollFixtures.ok(PayrollMutationResult("acknowledgement", "ack", 1, "pay", null))
            } else null }
            h.controller.acknowledge()!!.join()
            assertEquals("payroll_ack_committed", h.controller.state.value!!.message); assertTrue(h.journal.rows.isEmpty())
            assertEquals(500L, h.controller.state.value!!.detail!!.acknowledgedAt); assertNull(h.controller.acknowledge())
        }
    }
    @Test fun currentUnauthorizedClearsFinancialStateButRetainsUnknownJournal() = runBlocking {
        PayrollHarness(this).use { h ->
            h.opened(); h.custom = { if(it.method == "POST") PayrollFixtures.error(503) else null }; h.controller.acknowledge()!!.join()
            val original = h.journal.rows.values.single()
            h.custom = { PayrollFixtures.error(401) }; h.controller.recover()!!.join()
            assertNull(h.controller.state.value); assertEquals(1, h.expired); assertEquals(original, h.journal.rows.values.single())
        }
    }
    @Test fun changedPublicationNeverChangesTheUnknownOriginalPayload() = runBlocking {
        PayrollHarness(this).use { h ->
            h.opened(); h.custom = { if(it.method == "POST") PayrollFixtures.error(503) else null }; h.controller.acknowledge()!!.join()
            val original = h.journal.rows.values.single()
            h.detail = h.detail.copy(publicationId = "new-publication", publicationVersion = 7, publication = h.detail.publication!!.copy(id = "new-publication", contentVersion = 7))
            h.controller.detail("pay")!!.join(); assertEquals(original, h.controller.state.value!!.pending); assertNull(h.controller.acknowledge())
            h.controller.recover()!!.join(); h.controller.retryOriginal()!!.join()
            assertEquals(original, h.journal.rows.values.single())
            val posts = h.requests.filter { it.method == "POST" }; assertEquals(2, posts.size); assertEquals(posts[0].body.clone().readUtf8(), posts[1].body.clone().readUtf8())
        }
    }
}
