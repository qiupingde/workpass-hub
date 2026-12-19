package com.workpasshub.android

import com.workpasshub.android.data.*
import com.workpasshub.android.data.entitlement.*
import com.workpasshub.android.ui.entitlement.*
import kotlinx.coroutines.*
import kotlinx.serialization.json.*
import okhttp3.CookieJar
import okhttp3.mockwebserver.*
import org.junit.Assert.*
import org.junit.Test
import java.net.InetAddress
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.TimeUnit

/** Synthetic loopback only. These tests are not evidence of the live service or legal entitlement. */
class EntitlementContractTest {
    @get:org.junit.Rule val localizedResources = InlineXmlResourcesRule()

    private val config = """{"canManage":false,"canReviewRevocations":false,"personId":"person","timezone":"Asia/Singapore","today":"2026-10-28","policies":[{"id":"policy","key":"key","code":"QA","name":"QA day benefit","revision":1,"unit":"day","ticksPerUnit":2,"entitlementMode":"manual","funding":{"kind":"entitlement_lots","unit":"day"}}],"limits":{"pageSize":20,"maxPageSize":50,"maxLotsPerOperation":250,"maxAllocationsPerRequest":500,"maxLegacyYears":200,"maxAutomaticPeriods":2400}}"""
    private val account = """{"id":"account","personId":"person","personName":"QA person","policyKey":"key","policyName":"QA day benefit","unit":"day","ticksPerUnit":2,"version":1,"asOf":"2026-10-28","grantedTicks":10,"reservedTicks":0,"usedTicks":2,"expiredTicks":2,"revokedTicks":0,"transferredOutTicks":0,"availableTicks":6,"futureTicks":0,"dueExpiryTicks":0,"accrualDueTicks":0,"settlementDueYears":[],"legacyPolicyKey":null,"automaticGrantStartOn":"2026-01-01","canAccrue":false,"canMaintain":false}"""
    private val source = """{"kind":"public_holiday","label":"Synthetic holiday credit","businessDate":null,"holidayOn":"2026-01-01","calculationId":null,"legacyBalanceId":null,"requestId":null,"canOpenRecord":false,"sourceCurrent":null,"verifiedRawPhMinutes":null}"""
    private val lot = """{"id":"lot","accountId":"account","version":1,"unit":"day","ticksPerUnit":2,"validFrom":"2026-01-01","expiresOn":"2026-12-31","grantedTicks":10,"reservedTicks":0,"usedTicks":2,"expiredTicks":2,"revokedTicks":0,"transferredOutTicks":0,"availableTicks":6,"status":"active","parentLotId":null,"carryGeneration":0,"source":$source,"policyRevision":1,"createdAt":1,"managementReason":null,"canReverse":false}"""
    private val funding = """{"kind":"entitlement_lots","accountId":"account","unit":"day","ticksPerUnit":2,"requiredTicks":2,"availableTicks":6,"postedAvailableTicks":6,"accrualDueTicks":0,"coverageMinutes":540,"allocations":[{"lotId":"lot","pendingAccrualPeriod":null,"date":"2026-11-02","ticks":2,"validFrom":"2026-01-01","expiresOn":"2026-12-31"}],"fingerprint":"frozen-preview","blockers":[]}"""
    private val leave = """{"id":"leave","personId":"person","personName":"QA person","leaveType":"other","startOn":"2026-11-02","endOn":"2026-11-02","reason":"QA leave","status":"approved","version":2,"canRequestRevocation":true,"funding":$funding}"""
    private val revocation = """{"id":"revocation","requestId":"leave","personId":"person","personName":"QA person","version":1,"status":"pending","requestedBy":"user","requestedAt":1,"reason":"QA withdrawal reason","reviewedAt":null,"reviewReason":null,"leaveStartOn":"2026-11-02","leaveEndOn":"2026-11-02","coverageMinutes":540,"refund":{"unit":"day","ticksPerUnit":2,"ticks":2},"refundDestination":"original_lots","expiredRefundTicks":null,"canReview":false,"canCancel":true,"blockers":[]}"""
    private fun boot() = Bootstrap(User("user"), company = Company("company", "QA company"), membership = Membership("member", "employee", "person"), permissions = listOf("self.read", "self.clock"))
    private class Journal : EntitlementJournal {
        var pending: PendingEntitlementRequest? = null
        override fun read(identity: EntitlementIdentity) = pending?.takeIf { it.identity.sameJournalSubject(identity) }
        override fun write(request: PendingEntitlementRequest) { check(pending == null || pending == request) { "entitlement_unknown_outcome" }; pending = request }
        override fun clear(request: PendingEntitlementRequest) { check(pending == request); pending = null }
    }
    private inner class Backend : Dispatcher() {
        val calls = CopyOnWriteArrayList<RecordedRequest>()
        var configuration = config; var accountValue = account; var lotValue = lot; var leaveValue = leave; var revocationValue = revocation
        var deny: String? = null; var errorStatus = 403; var delayMs = 0L; var total = 1
        var postFailure = 0; var receiptPresent = true; var posts = 0; var capability: String? = null
        private fun ok(value: String) = MockResponse().setBody("""{"code":0,"data":$value}""").setBodyDelay(delayMs, TimeUnit.MILLISECONDS)
        private fun error(status: Int) = MockResponse().setResponseCode(status).setBody("""{"code":-1,"message":"private internal diagnostic"}""")
        override fun dispatch(request: RecordedRequest): MockResponse {
            calls += request
            val url = request.requestUrl!!; val view = url.queryParameter("view")
            if (view == deny && deny != null) return error(errorStatus)
            if (request.method == "POST") { posts++; if (postFailure != 0) return error(postFailure)
                val action = entitlementJson.parseToJsonElement(request.body.clone().readUtf8()).jsonObject["action"]!!.jsonPrimitive.content
                if (action == "accrual.preview") {
                    val policy = entitlementJson.parseToJsonElement(configuration).jsonObject["policies"]!!.jsonArray.single()
                    return ok("""{"canApply":true,"blockers":[],"fingerprint":"accrual-frozen","accountId":"account","person":{"id":"person","name":"QA person","personCode":"QA"},"policy":$policy,"asOf":"2026-10-28","totalTicks":2,"periods":[{"key":"past-period","validFrom":"2025-01-01","expiresOn":"2025-12-31","ticks":2,"immediatelyExpired":true}]}""")
                }
                return ok(if (url.encodedPath.endsWith("/mobile/leave")) """{"id":"leave"}""" else if (action == "accrual.apply") """{"id":"account","version":2}""" else """{"id":"revocation","version":1}""") }
            if (url.encodedPath.endsWith("/mobile/leave")) return ok("""{"items":[$leaveValue],"total":1,"page":1,"pageSize":1,"canReview":false}""")
            val page = url.queryParameter("page")?.toIntOrNull() ?: 1
            fun rows(item: String) = ok("""{"items":${if (page > maxOf(1, (total + 19) / 20)) "[]" else "[$item]"},"total":$total,"page":$page,"pageSize":20}""")
            return when (view) {
                "capabilities" -> capability?.let { ok(it) } ?: error(404)
                "configuration" -> ok(configuration)
                "accounts" -> rows(accountValue)
                "account" -> ok(accountValue)
                "lots" -> rows(lotValue)
                "ledger", "cycles" -> ok("""{"items":[],"total":0,"page":$page,"pageSize":20}""")
                "lot" -> ok("""{"account":$accountValue,"lot":$lotValue,"cycle":null,"applicabilityBasis":null}""")
                "revocations" -> rows(revocationValue)
                "revocation" -> ok(revocationValue)
                "receipt" -> if (receiptPresent) ok("""{"id":"revocation","version":1}""") else error(404)
                "leaveReceipt" -> if (receiptPresent) ok("""{"id":"leave"}""") else error(404)
                else -> error(404)
            }
        }
    }
    private inner class Harness(scope: CoroutineScope, val backend: Backend, server: MockWebServer) {
        var boot = boot(); var expired = 0; var denied = 0; var committed = 0
        val api = WorkPassApi("http://127.0.0.1:${server.port}/", CookieJar.NO_COOKIES)
        val journal = Journal()
        val c = EntitlementController(scope, { api }, { boot }, journal, { expired++ }, { denied++ }, { committed++ })
        suspend fun idle() { withTimeout(8000) { while (c.state.value?.loading == true) delay(5) } }
        suspend fun open() { c.open(); idle() }
        suspend fun detail() { open(); c.lot("lot"); idle() }
        suspend fun leave() { c.leave("leave", "mine"); idle() }
    }
    private suspend fun test(scope: CoroutineScope, block: suspend (Harness) -> Unit) {
        MockWebServer().use { server -> val backend = Backend(); server.dispatcher = backend; server.start(InetAddress.getByName("127.0.0.1"), 0)
            val h = Harness(scope, backend, server); try { block(h) } finally { h.c.clear() }
        }
    }

    @Test fun dayTicksRemainSeparateFrom540MinuteCoverage() {
        val value = entitlementJson.decodeFromString<LeaveFunding>(funding); value.validate(540, saved = true)
        assertEquals("1", entitlementNumber(value.requiredTicks, value.ticksPerUnit)); assertEquals(540, value.coverageMinutes)
        assertEquals("0.5", entitlementNumber(1, 2)); assertEquals("-0.5", entitlementNumber(-1, 2)); assertEquals("95", entitlementNumber(95, 1))
    }
    @Test fun wrongScalesUnknownUnitsNegativeBalancesAndUnsafeIntegersAreRejected() {
        listOf(Triple("day", 1, 1L), Triple("minute", 2, 1L), Triple("hour", 1, 60L), Triple("minute", 1, -1L), Triple("minute", 1, 9007199254740992L)).forEach { (unit, scale, value) -> assertTrue(runCatching { entitlementTicks(unit, scale, value) }.isFailure) }
        entitlementTicks("day", 2, -1, signed = true)
    }
    @Test fun savedFundingCannotContainVirtualPeriodsOrMissingAndMismatchedLots() {
        val value = entitlementJson.decodeFromString<LeaveFunding>(funding)
        val virtual = value.copy(allocations = listOf(value.allocations.single().copy(lotId = null, pendingAccrualPeriod = "month:2026-10")))
        virtual.validate(saved = false); assertTrue(runCatching { virtual.validate(saved = true) }.isFailure)
        assertTrue(runCatching { value.copy(requiredTicks = 3).validate(saved = true) }.isFailure)
        assertTrue(runCatching { value.copy(accountId = null).validate(saved = true) }.isFailure)
        assertTrue(runCatching { value.validate(480) }.isFailure)
    }
    @Test fun missingRequiredBalanceDoesNotDecodeAsZeroAndLegacyFieldsStayOptional() {
        assertTrue(runCatching { entitlementJson.decodeFromString<EntitlementAccount>(account.replace("\"availableTicks\":6,", "")) }.isFailure)
        val old = entitlementJson.decodeFromString<LeaveRequest>(leave.substringBefore(",\"canRequestRevocation\"") + "}")
        assertNull(old.funding); assertNull(old.revocation); assertFalse(old.canRequestRevocation)
        assertFalse(LeaveDraft(reason = "QA").submission().containsKey("fundingFingerprint"))
    }
    @Test fun fundingFingerprintGoesOnlyInSubmissionWithoutClientAmounts() {
        val draft = LeaveDraft(policyId = "policy", reason = "QA", idempotencyKey = "stable-qa-key")
        assertEquals("frozen", draft.submission("frozen")["fundingFingerprint"]?.jsonPrimitive?.content)
        assertFalse(draft.applicationFields().containsKey("fundingFingerprint")); assertFalse(draft.submission("frozen").containsKey("allocations")); assertFalse(draft.submission("frozen").containsKey("requiredTicks"))
    }
    @Test fun nullRefundAndCycleAmountsAreNotSynthesizedAsZero() {
        val row = entitlementJson.decodeFromString<LeaveRevocation>(revocation.replace("{\"unit\":\"day\",\"ticksPerUnit\":2,\"ticks\":2}", "null")); row.validate(); assertNull(row.refund); assertNull(row.expiredRefundTicks)
        assertFalse(entitlementLabel("unrecognized-private-diagnostic").contains("unrecognized-private-diagnostic"))
    }
    @Test fun cycleUsesAccountUnitAndRejectsUnsafeAmountsBeforeRendering() {
        val accountValue = entitlementJson.decodeFromString<EntitlementAccount>(account)
        val row = EntitlementCycle("cycle", accountValue.id, 2026, 1, "open", "policy", 1, EntitlementCarryRule(true, 5000, null, 6, 1), null, null, null, null)
        row.validate(accountValue); assertNull(row.carriedTicks); assertNull(row.carryRule.capTicks)
        assertTrue(runCatching { row.copy(carriedTicks = 9007199254740992L).validate(accountValue) }.isFailure)
        assertTrue(runCatching { row.copy(accountId = "other").validate(accountValue) }.isFailure)
        assertTrue(runCatching { row.copy(carryRule = row.carryRule.copy(capTicks = -1)).validate(accountValue) }.isFailure)
    }
    @Test fun journalAllowsOnlyExplicitOnlineSupportedActionsAndIdentityIsFullyScoped() {
        val id = EntitlementIdentity.from("https://qa.invalid/", boot())!!
        val a = PendingEntitlementRequest(id, "api/hr/leave-entitlements", "revocation.request", buildJsonObject { put("idempotencyKey", "stable-qa-key") }, 1)
        a.validate(); assertTrue(runCatching { a.copy(action = "grant.confirm").validate() }.isFailure)
        assertTrue(runCatching { a.copy(endpoint = "https://other.invalid").validate() }.isFailure)
        a.copy(leaveFormat = "roster-v2").validate()
        a.copy(action = "accrual.apply", leaveFormat = "roster-v2").validate()
        assertTrue(runCatching { a.copy(action = "grant.confirm", leaveFormat = "roster-v2").validate() }.isFailure)
        val roster = a.copy(endpoint = "api/hr/mobile/leave", action = "submit", leaveFormat = "roster-v2")
        roster.validate()
        assertTrue(runCatching { roster.copy(leaveFormat = "unknown").validate() }.isFailure)
        val serialized = entitlementJson.encodeToString(PendingEntitlementRequest.serializer(), roster)
        assertEquals("roster-v2", entitlementJson.decodeFromString<PendingEntitlementRequest>(serialized).leaveFormat)
        val crossYear = roster.copy(data = LeaveDraft(reason="Synthetic").submission(previewFingerprint="seen", yearBreakdownFormat=true))
        val restored = entitlementJson.decodeFromString<PendingEntitlementRequest>(entitlementJson.encodeToString(PendingEntitlementRequest.serializer(), crossYear))
        assertEquals("v1", restored.data["yearBreakdownFormat"]?.jsonPrimitive?.content)
        assertFalse(entitlementJson.decodeFromString<PendingEntitlementRequest>(serialized).data.containsKey("yearBreakdownFormat"))
        val legacyJson = entitlementJson.encodeToString(PendingEntitlementRequest.serializer(), a).replace(",\"leaveFormat\":null", "")
        assertFalse(legacyJson.contains("leaveFormat")); assertNull(entitlementJson.decodeFromString<PendingEntitlementRequest>(legacyJson).leaveFormat)
        listOf(id.copy(userId = "other"), id.copy(companyId = "other"), id.copy(personId = "rebound"), id.copy(membershipId = "new"), id.copy(role = "hr"), id.copy(permissions = emptyList())).forEach { assertNotEquals(id.scope, it.scope) }
        listOf(id.copy(server = "https://other.invalid/"), id.copy(userId = "other"), id.copy(companyId = "other"), id.copy(personId = "rebound"), id.copy(personId = null), id.copy(membershipId = "new")).forEach { assertNotEquals(id.journalScope, it.journalScope); assertFalse(id.sameJournalSubject(it)) }
        listOf(id.copy(role = "hr"), id.copy(permissions = emptyList()), id.copy(permissions = id.permissions + "leave.review")).forEach { assertEquals(id.journalScope, it.journalScope); assertTrue(id.sameJournalSubject(it)) }
    }
    @Test fun rosterRevocationRecoveryPreservesFormatAndRefusesStaleCapability() = runBlocking { test(this) { h ->
        val cap = """{"companyId":"company","userId":"user","supportedFormats":["fixed-v1","roster-v2"],"selectedFormat":"roster-v2","roster":{"read":true,"submit":true,"review":false},"rosterPolicyIds":["policy"]}"""
        val segments = """[{"date":"2026-11-02","businessDate":"2026-11-02","startMinute":960,"endMinute":1440,"chargeMinutes":480},{"date":"2026-11-03","businessDate":"2026-11-02","startMinute":0,"endMinute":60,"chargeMinutes":60}]"""
        h.backend.capability = cap
        h.backend.leaveValue = leave.dropLast(1) + ",\"calculationMode\":\"roster\",\"policyId\":\"policy\",\"durationMinutes\":540,\"segments\":$segments}"
        h.backend.revocationValue = revocation.dropLast(1) + ",\"calculationMode\":\"roster\",\"segments\":$segments}"
        h.leave(); assertEquals("roster", h.c.state.value!!.leave?.calculationMode)
        h.backend.postFailure = 503; h.c.requestRevocation("QA roster"); h.idle()
        val pending = h.journal.pending!!; assertEquals("roster-v2", pending.leaveFormat)
        val first = h.backend.calls.last { it.method == "POST" }; assertEquals("roster-v2", first.getHeader("X-WorkPass-Leave-Format"))
        h.backend.receiptPresent = false; h.c.recover(); h.idle()
        h.backend.capability = null; h.c.retryOriginal(); h.idle(); assertEquals(1, h.backend.posts); assertEquals(pending, h.journal.pending)
        h.backend.capability = cap; h.backend.postFailure = 0; h.c.retryOriginal(); h.idle()
        val posts = h.backend.calls.filter { it.method == "POST" }; assertEquals(2, posts.size); assertEquals(first.body.clone().readUtf8(), posts.last().body.clone().readUtf8()); assertEquals("roster-v2", posts.last().getHeader("X-WorkPass-Leave-Format"))
        assertNull(h.journal.pending); assertEquals("roster", h.c.state.value!!.revocation?.calculationMode)
    } }
    @Test fun delayedLeaveReadCannotCrossCompanyOrUserSwitch() = runBlocking { test(this) { h ->
        h.backend.delayMs = 250
        h.c.leave("leave", "mine")
        delay(50)
        h.boot = h.boot.copy(user = User("other"), company = Company("other-company", "Other"))
        delay(700)
        assertNull(h.c.state.value?.leave)
        assertFalse(h.backend.calls.any { it.requestUrl!!.encodedPath.endsWith("/mobile/leave") })
    } }
    @Test fun rosterAccountReadsRequireMatchingNestedFormatAndAccrualRecoveryRetainsHeader() = runBlocking { test(this) { h ->
        h.backend.capability = """{"companyId":"company","userId":"user","supportedFormats":["fixed-v1","roster-v2"],"selectedFormat":"roster-v2","roster":{"read":true,"submit":true,"review":false,"revocationReview":false},"rosterPolicyIds":["policy"]}"""
        h.backend.configuration = config.replace("\"funding\":{", "\"calculationMode\":\"roster\",\"funding\":{")
        h.backend.accountValue = account.replace("\"canAccrue\":false", "\"canAccrue\":true").dropLast(1) + ",\"calculationMode\":\"roster\"}"
        h.backend.lotValue = lot.dropLast(1) + ",\"calculationMode\":\"roster\"}"
        h.open(); assertEquals("roster",h.c.state.value!!.accounts.items.single().calculationMode)
        h.c.account("account");h.idle();assertEquals("roster",h.c.state.value!!.lots.items.single().calculationMode)
        assertTrue(h.backend.calls.filter { it.requestUrl!!.queryParameter("view") in listOf("configuration","accounts","account","lots") && it.requestUrl!!.encodedPath.endsWith("leave-entitlements") }.all { it.getHeader("X-WorkPass-Leave-Format")=="roster-v2" })
        h.backend.lotValue=lot;h.c.account("account");h.idle();assertNull(h.c.state.value!!.account);assertNotNull(h.c.state.value!!.error)
        h.backend.lotValue=lot.dropLast(1) + ",\"calculationMode\":\"roster\"}";h.c.account("account");h.idle();h.c.accrual();h.idle();assertEquals("roster",h.c.state.value!!.accrual!!.policy.calculationMode)
        h.backend.postFailure=503;h.c.applyAccrual();h.idle();val pending=h.journal.pending!!;assertEquals("roster-v2",pending.leaveFormat)
        h.backend.receiptPresent=true;h.c.recover();h.idle();assertNull(h.journal.pending)
        assertEquals("roster-v2",h.backend.calls.last { it.requestUrl!!.queryParameter("view")=="receipt" }.getHeader("X-WorkPass-Leave-Format"))
    } }
    @Test fun revocationReviewUsesIndependentPermissionAndRechecksBeforeWrite() = runBlocking { test(this) { h ->
        val cap = """{"companyId":"company","userId":"user","supportedFormats":["fixed-v1","roster-v2"],"selectedFormat":"roster-v2","roster":{"read":true,"submit":false,"review":false,"revocationReview":true},"rosterPolicyIds":[]}"""
        val segments = """[{"date":"2026-11-02","businessDate":"2026-11-02","startMinute":960,"endMinute":1440,"chargeMinutes":480},{"date":"2026-11-03","businessDate":"2026-11-02","startMinute":0,"endMinute":60,"chargeMinutes":60}]"""
        h.backend.capability = cap
        h.backend.revocationValue = revocation.replace("\"canReview\":false", "\"canReview\":true").dropLast(1) + ",\"calculationMode\":\"roster\",\"segments\":$segments}"
        h.c.revocation("revocation"); h.idle(); assertTrue(h.c.state.value!!.rosterCapability!!.rosterRevocationReview); assertFalse(h.c.state.value!!.rosterCapability!!.rosterReview)
        h.backend.capability = cap.replace("\"revocationReview\":true", "\"revocationReview\":false")
        h.c.decideRevocation("approved", "QA reviewer"); h.idle(); assertEquals(0, h.backend.posts); assertNull(h.journal.pending)
        h.backend.capability = cap; h.c.revocation("revocation"); h.idle(); h.c.decideRevocation("approved", "QA reviewer"); h.idle()
        assertEquals(1, h.backend.posts); assertEquals("roster-v2", h.backend.calls.last { it.method == "POST" }.getHeader("X-WorkPass-Leave-Format"))
    } }
    @Test fun permissionChangeKeepsUnknownOutcomeGuardAndRetriesOriginalKey() = runBlocking { test(this) { h ->
        h.leave(); h.backend.postFailure = 503; h.c.requestRevocation("QA unknown before permission deploy"); h.idle(); val original = h.journal.pending!!
        h.boot = h.boot.copy(permissions = h.boot.permissions + "leave.review"); h.c.clear(); h.open(); h.leave()
        assertEquals(original, h.c.state.value!!.pending)
        h.backend.postFailure = 0; h.c.requestRevocation("QA second attempt"); h.idle(); assertEquals(1, h.backend.posts); assertEquals(original, h.journal.pending)
        h.backend.receiptPresent = false; h.c.recover(); h.idle(); assertTrue(h.c.state.value!!.receiptMissing)
        h.c.retryOriginal(); h.idle(); val posts = h.backend.calls.filter { it.method == "POST" }; assertEquals(2, posts.size); assertEquals(posts[0].body.clone().readUtf8(), posts[1].body.clone().readUtf8()); assertNull(h.journal.pending)
    } }
    @Test fun accountPagingCarriesOwnPersonAndNeverCallsMutation() = runBlocking { test(this) { h -> h.open(); val url = h.backend.calls.last().requestUrl!!; assertEquals("accounts", url.queryParameter("view")); assertEquals("person", url.queryParameter("personId")); assertEquals("company", url.queryParameter("companyId")); assertEquals("20", url.queryParameter("pageSize")); assertEquals(0, h.backend.posts) } }
    @Test fun lotAndLedgerReadsUseExactIdsAndNoGlobalScan() = runBlocking { test(this) { h -> h.detail(); assertEquals("lot", h.backend.calls.last().requestUrl!!.queryParameter("id")); h.c.account("account", EntitlementAccountTab.LEDGER, 2); h.idle(); val url = h.backend.calls.last().requestUrl!!; assertEquals("account", url.queryParameter("accountId")); assertEquals("ledger", url.queryParameter("view")); assertEquals("1", url.queryParameter("page")); assertEquals(0, h.backend.posts) } }
    @Test fun pageShrinkFallsBackOnceToLastAvailablePage() = runBlocking { test(this) { h -> h.open(); h.backend.total = 20; h.c.accounts(2); h.idle(); assertEquals(1, h.c.state.value!!.accounts.page); assertEquals(listOf("2", "1"), h.backend.calls.filter { it.requestUrl!!.queryParameter("view") == "accounts" }.takeLast(2).map { it.requestUrl!!.queryParameter("page") }) } }
    @Test fun crossPersonBalanceAndChangedConfigurationBindingFailClosed() = runBlocking { test(this) { h -> h.backend.accountValue = account.replace("\"personId\":\"person\"", "\"personId\":\"other\""); h.open(); assertTrue(h.c.state.value!!.accounts.items.isEmpty()); assertEquals("invalid_response", h.c.state.value!!.error)
        h.backend.configuration = config.replace("\"personId\":\"person\"", "\"personId\":\"rebound\""); val count = h.backend.calls.count { it.requestUrl!!.queryParameter("view") == "accounts" }; h.c.accounts(); h.idle(); assertEquals(count, h.backend.calls.count { it.requestUrl!!.queryParameter("view") == "accounts" }) } }
    @Test fun revokedLot403ClearsEverySensitiveDetailAndCapability() = runBlocking { test(this) { h -> h.detail(); assertNotNull(h.c.state.value!!.lot); h.backend.deny = "lot"; h.c.refresh(); h.idle(); assertNull(h.c.state.value!!.lot); assertNull(h.c.state.value!!.configuration); assertNull(h.c.state.value!!.pending); assertEquals("unavailable", h.c.state.value!!.error); assertEquals(1, h.denied) } }
    @Test fun exact404AfterConfigSuccessIsNotAnUnsupportedService() = runBlocking { test(this) { h -> h.detail(); h.backend.deny = "lot"; h.backend.errorStatus = 404; h.c.refresh(); h.idle(); assertFalse(h.c.state.value!!.unsupported); assertNull(h.c.state.value!!.lot) } }
    @Test fun httpFailureDoesNotLeavePreviousLotDisplayed() = runBlocking { test(this) { h -> h.detail(); h.backend.deny = "lot"; h.backend.errorStatus = 503; h.c.refresh(); h.idle(); assertNull(h.c.state.value!!.lot); assertNotNull(h.c.state.value!!.error) } }
    @Test fun unauthorizedClearsSessionCallbackAndState() = runBlocking { test(this) { h -> h.detail(); h.backend.deny = "lot"; h.backend.errorStatus = 401; h.c.refresh(); h.idle(); assertNull(h.c.state.value); assertEquals(1, h.expired) } }
    @Test fun delayedReadCannotSurviveCompanyChange() = runBlocking { test(this) { h -> h.detail(); h.backend.delayMs = 160; h.c.refresh(); delay(25); h.boot = h.boot.copy(company = Company("other", "Other")); delay(230); h.idle(); assertNull(h.c.state.value) } }
    @Test fun delayedReadCannotSurviveBindingChangeOrExplicitLogout() = runBlocking { test(this) { h -> h.detail(); h.backend.delayMs = 160; h.c.refresh(); delay(25); h.boot = h.boot.copy(membership = h.boot.membership!!.copy(personId = "rebound")); delay(230); h.idle(); assertNull(h.c.state.value)
        h.boot = boot(); h.backend.delayMs = 0; h.detail(); h.c.clear(); delay(20); assertNull(h.c.state.value) } }
    @Test fun canOpenFalseAndManagerNotesCannotBeExposedBySourceNavigation() = runBlocking { test(this) { h -> h.detail(); val count = h.backend.calls.size; h.c.openSource(); delay(20); assertEquals(count, h.backend.calls.size)
        h.backend.lotValue = lot.replace("\"managementReason\":null", "\"managementReason\":\"private HR agreement\""); h.c.refresh(); h.idle(); assertNull(h.c.state.value!!.lot) } }
    @Test fun unauthorizedReviewAndAccrualButtonsCannotTriggerPost() = runBlocking { test(this) { h -> h.c.revocation("revocation"); h.idle(); h.c.decideRevocation("approved", "QA"); delay(20); assertEquals(0, h.backend.posts); h.c.account("account"); h.idle(); h.c.accrual(); delay(20); assertEquals(0, h.backend.posts) } }
    @Test fun revokeRequestWritesOriginalIdVersionAndReasonAndReadsExactResult() = runBlocking { test(this) { h -> h.leave(); h.c.requestRevocation("QA whole request"); h.idle(); assertEquals("revocation", h.c.state.value!!.revocation?.id); val post = h.backend.calls.single { it.method == "POST" }; val body = entitlementJson.parseToJsonElement(post.body.clone().readUtf8()).jsonObject; assertEquals("revocation.request", body["action"]!!.jsonPrimitive.content); val data = body["data"]!!.jsonObject; assertEquals("leave", data["requestId"]!!.jsonPrimitive.content); assertEquals(2, data["version"]!!.jsonPrimitive.int); assertTrue(data["idempotencyKey"]!!.jsonPrimitive.content.length >= 8); assertNull(h.journal.pending); assertEquals(1, h.committed) } }
    @Test fun mutation403ClearsOldLeaveButRetainsHiddenOriginalJournal() = runBlocking { test(this) { h -> h.leave(); h.backend.postFailure = 403; h.c.requestRevocation("QA"); h.idle(); assertNull(h.c.state.value!!.leave); assertNull(h.c.state.value!!.pending); assertNotNull(h.journal.pending); assertEquals(0, h.committed) } }
    @Test fun unknownMutationReopensAndRecoversReceiptWithoutDuplicateWrite() = runBlocking { test(this) { h -> h.leave(); h.backend.postFailure = 503; h.c.requestRevocation("QA"); h.idle(); val original = h.journal.pending!!; assertNotNull(h.c.state.value!!.pending); h.c.clear(); h.open(); assertEquals(original, h.c.state.value!!.pending); h.c.recover(); h.idle(); assertNull(h.journal.pending); assertEquals(1, h.backend.posts); assertEquals("revocation", h.c.state.value!!.revocation?.id) } }
    @Test fun missingReceiptKeepsUnknownAndRetryUsesExactlySameBodyAndKey() = runBlocking { test(this) { h -> h.leave(); h.backend.postFailure = 503; h.c.requestRevocation("QA"); h.idle(); val original = h.journal.pending!!; h.backend.receiptPresent = false; h.c.recover(); h.idle(); assertEquals(original, h.journal.pending); assertTrue(h.c.state.value!!.receiptMissing); assertNull(h.c.state.value!!.leave)
        h.backend.postFailure = 0; h.c.retryOriginal(); h.idle(); val posts = h.backend.calls.filter { it.method == "POST" }; assertEquals(2, posts.size); assertEquals(posts[0].body.clone().readUtf8(), posts[1].body.clone().readUtf8()); assertNull(h.journal.pending) } }
    @Test fun knownAtomic409ClearsJournalWithoutAutomaticallyChangingKeyOrRetrying() = runBlocking { test(this) { h -> h.leave(); h.backend.postFailure = 409; h.c.requestRevocation("QA"); h.idle(); assertNull(h.journal.pending); assertEquals(1, h.backend.posts); assertNull(h.c.state.value!!.leave); assertEquals(0, h.committed) } }
    private fun unknownReplayRefusalRetainsOriginal(status: Int) = runBlocking { test(this) { h ->
        h.leave(); h.backend.postFailure = 503; h.c.requestRevocation("QA unknown first attempt"); h.idle()
        val original = h.journal.pending!!; h.backend.receiptPresent = false; h.c.recover(); h.idle()
        assertTrue(h.c.state.value!!.receiptMissing)
        h.backend.postFailure = status; h.c.retryOriginal(); h.idle()
        assertEquals(original, h.journal.pending); assertEquals(original, h.c.state.value!!.pending)
        assertNull(h.c.state.value!!.leave); assertEquals(0, h.committed); assertEquals(2, h.backend.posts)
        val posts = h.backend.calls.filter { it.method == "POST" }
        assertEquals(posts[0].body.clone().readUtf8(), posts[1].body.clone().readUtf8())
        h.c.clear(); h.open(); assertEquals(original, h.c.state.value!!.pending)
        h.backend.receiptPresent = true; h.c.recover(); h.idle()
        assertNull(h.journal.pending); assertEquals("revocation", h.c.state.value!!.revocation?.id)
        assertEquals(2, h.backend.posts); assertEquals(1, h.committed)
    } }
    @Test fun unknownReplay400KeepsOriginalUntilExactReceiptConfirmsCommit() = unknownReplayRefusalRetainsOriginal(400)
    @Test fun unknownReplay409KeepsOriginalUntilExactReceiptConfirmsCommit() = unknownReplayRefusalRetainsOriginal(409)
    @Test fun unknownReplay422KeepsOriginalUntilExactReceiptConfirmsCommit() = unknownReplayRefusalRetainsOriginal(422)
    @Test fun fundedLeaveUsesOriginalPreviewAndLeaveReceiptWithoutInventedVersion() = runBlocking { test(this) { h ->
        val projection = entitlementJson.decodeFromString<LeaveFunding>(funding)
        val draft = LeaveDraft(policyId = "policy", reason = "QA", startOn = "2026-11-02", endOn = "2026-11-02", idempotencyKey = "qa-funding-fixed-key")
        val preview = LeavePreview(true, true, durationMinutes = 540, funding = projection)
        h.backend.postFailure = 503; h.c.submitLeave(draft, preview); h.idle(); val body = entitlementJson.parseToJsonElement(h.backend.calls.single { it.method == "POST" }.body.clone().readUtf8()).jsonObject["data"]!!.jsonObject
        assertEquals("frozen-preview", body["fundingFingerprint"]!!.jsonPrimitive.content); assertEquals("qa-funding-fixed-key", body["idempotencyKey"]!!.jsonPrimitive.content); assertFalse(body.containsKey("requiredTicks")); h.c.clear(); h.open(); h.c.recover(); h.idle(); assertEquals("leave", h.c.state.value!!.leave?.id); assertTrue(h.backend.calls.any { it.requestUrl!!.queryParameter("view") == "leaveReceipt" }); assertEquals(1, h.backend.posts)
    } }
    @Test fun managedLegacyMinutesAlsoPersistTheViewedFingerprintAndRecoverExactLeaveReceipt() = runBlocking { test(this) { h ->
        val draft = LeaveDraft(policyId = "policy", reason = "QA minutes", startOn = "2026-11-02", endOn = "2026-11-02", idempotencyKey = "managed-fixed-key")
        val preview = LeavePreview(true, true, policyId = "policy", durationMinutes = 540, previewFingerprint = "seen-personal-days")
        h.backend.postFailure = 503; h.c.submitLeave(draft, preview); h.idle()
        val original = h.journal.pending!!; assertEquals("seen-personal-days", original.data["previewFingerprint"]!!.jsonPrimitive.content)
        assertFalse(original.data.containsKey("fundingFingerprint")); assertEquals("managed-fixed-key", original.requestKey)
        h.c.clear(); h.open(); h.c.recover(); h.idle()
        assertNull(h.journal.pending); assertEquals(1, h.backend.posts); assertEquals("leave", h.c.state.value!!.leave?.id)
        assertTrue(h.backend.calls.any { it.requestUrl!!.queryParameter("view") == "leaveReceipt" && it.requestUrl!!.queryParameter("requestKey") == original.requestKey })
    } }
    @Test fun unknownManagedMinuteSubmitKeepsExactWireAcross409AndDoesNotAcceptNewPreview() = runBlocking { test(this) { h ->
        val draft = LeaveDraft(policyId = "policy", reason = "QA", idempotencyKey = "fixed-unknown-key")
        val preview = LeavePreview(true, true, policyId = "policy", durationMinutes = 480, previewFingerprint = "original-days")
        h.backend.postFailure = 503; h.c.submitLeave(draft, preview); h.idle(); val original = h.journal.pending!!
        val refusal = runCatching { h.c.submitLeave(draft.copy(reason = "changed", idempotencyKey = "new-key"), preview.copy(previewFingerprint = "new-days")) }.exceptionOrNull()
        assertEquals("entitlement_unknown_outcome", refusal?.message); h.idle()
        assertEquals(original, h.journal.pending); assertEquals(1, h.backend.posts)
        h.backend.receiptPresent = false; h.c.recover(); h.idle(); h.backend.postFailure = 409; h.c.retryOriginal(); h.idle()
        assertEquals(original, h.journal.pending)
        val bodies = h.backend.calls.filter { it.method == "POST" }.map { it.body.clone().readUtf8() }; assertEquals(2, bodies.size); assertEquals(bodies[0], bodies[1])
        h.c.clear(); h.open(); h.backend.receiptPresent = true; h.c.recover(); h.idle(); assertNull(h.journal.pending); assertEquals(2, h.backend.posts)
    } }
    @Test fun fundedManagedLeaveSendsBothSeenFingerprintsAndInitial409DoesNotStayUnknown() = runBlocking { test(this) { h ->
        val projection = entitlementJson.decodeFromString<LeaveFunding>(funding)
        val preview = LeavePreview(true, true, durationMinutes = 540, funding = projection, previewFingerprint = "seen-days")
        h.backend.postFailure = 409; h.c.submitLeave(LeaveDraft(reason = "QA"), preview); h.idle()
        val body = entitlementJson.parseToJsonElement(h.backend.calls.single { it.method == "POST" }.body.clone().readUtf8()).jsonObject["data"]!!.jsonObject
        assertEquals("seen-days", body["previewFingerprint"]!!.jsonPrimitive.content); assertEquals("frozen-preview", body["fundingFingerprint"]!!.jsonPrimitive.content); assertNull(h.journal.pending); assertEquals(0, h.committed)
    } }
    @Test fun originalLegacyPayloadWithoutNewFingerprintIsNeverUpgradedDuringRecovery() = runBlocking { test(this) { h ->
        val preview = LeavePreview(true, true, durationMinutes = 480)
        h.backend.postFailure = 503; h.c.submitLeave(LeaveDraft(reason = "Old seen preview", idempotencyKey = "old-fixed-key"), preview); h.idle()
        val original = h.journal.pending!!; assertFalse(original.data.containsKey("previewFingerprint")); h.c.clear(); h.open()
        h.backend.receiptPresent = false; h.c.recover(); h.idle(); h.backend.postFailure = 422; h.c.retryOriginal(); h.idle()
        assertEquals(original, h.journal.pending); val bodies = h.backend.calls.filter { it.method == "POST" }.map { it.body.clone().readUtf8() }; assertEquals(bodies[0], bodies[1]); assertFalse(bodies.last().contains("previewFingerprint"))
    } }
    @Test fun explicitAccrualPreviewDoesNotPostUntilUserConfirmsOriginalFingerprint() = runBlocking { test(this) { h ->
        h.backend.accountValue = account.replace("\"canAccrue\":false", "\"canAccrue\":true"); h.open(); h.c.account("account"); h.idle(); assertEquals(0, h.backend.posts)
        h.c.accrual(); h.idle(); assertTrue(h.c.state.value!!.accrual!!.periods.single().immediatelyExpired); assertEquals(1, h.backend.posts); assertNull(h.journal.pending)
        h.c.applyAccrual(); h.idle(); assertEquals("account", h.c.state.value!!.account!!.id); assertEquals(2, h.backend.posts)
        val body = entitlementJson.parseToJsonElement(h.backend.calls.last { it.method == "POST" }.body.clone().readUtf8()).jsonObject
        assertEquals("accrual.apply", body["action"]!!.jsonPrimitive.content); assertEquals("accrual-frozen", body["data"]!!.jsonObject["fingerprint"]!!.jsonPrimitive.content); assertFalse(body["data"]!!.jsonObject.containsKey("totalTicks"))
    } }
    @Test fun withdrawRevocationUsesItsOwnActionAndNeverPendingLeaveCancel() = runBlocking { test(this) { h ->
        h.c.revocation("revocation"); h.idle(); h.c.decideRevocation("cancel", "QA changed decision"); h.idle()
        val post = h.backend.calls.single { it.method == "POST" }; assertEquals("/api/hr/leave-entitlements", post.requestUrl!!.encodedPath)
        val body = entitlementJson.parseToJsonElement(post.body.clone().readUtf8()).jsonObject
        assertEquals("revocation.cancel", body["action"]!!.jsonPrimitive.content); assertEquals("revocation", body["data"]!!.jsonObject["id"]!!.jsonPrimitive.content); assertEquals("QA changed decision", body["data"]!!.jsonObject["reason"]!!.jsonPrimitive.content)
    } }
    @Test fun secondFundedLeaveCannotReplaceUnknownFirstFingerprintOrRequestKey() = runBlocking { test(this) { h ->
        val projection = entitlementJson.decodeFromString<LeaveFunding>(funding); val preview = LeavePreview(true, true, durationMinutes = 540, funding = projection)
        h.backend.postFailure = 503; h.c.submitLeave(LeaveDraft(reason = "first", idempotencyKey = "first-request-key"), preview); h.idle(); val original = h.journal.pending!!
        val refusal = runCatching { h.c.submitLeave(LeaveDraft(reason = "changed", idempotencyKey = "second-request-key"), preview.copy(funding = projection.copy(fingerprint = "changed"))) }.exceptionOrNull()
        assertEquals("entitlement_unknown_outcome", refusal?.message); h.idle()
        assertEquals(original, h.journal.pending); assertEquals(original, h.c.state.value!!.pending); assertEquals(1, h.backend.posts); assertEquals("entitlement_unknown_outcome", h.c.state.value!!.error)
    } }
    @Test fun secondManagedLeaveCannotCancelAnInFlightSubmission() = runBlocking { test(this) { h ->
        val draft = LeaveDraft(policyId = "policy", reason = "first", idempotencyKey = "first-request-key")
        val preview = LeavePreview(true, true, policyId = "policy", durationMinutes = 480, previewFingerprint = "seen-days")
        h.backend.delayMs = 500
        h.c.submitLeave(draft, preview)
        assertTrue(h.c.state.value!!.loading)
        val refused = runCatching { h.c.submitLeave(draft.copy(reason = "second", idempotencyKey = "second-request-key"), preview) }.exceptionOrNull()
        assertEquals("entitlement_request_in_progress", refused?.message)
        h.idle()
        assertEquals(1, h.backend.posts)
        assertNull(h.journal.pending)
        assertEquals(1, h.committed)
    } }
    @Test fun blockedLeaveSubmitErrorsHaveLocalizedMessages() {
        assertEquals(R.string.leave_prior_request_processing, com.workpasshub.android.ui.friendlyMessageResource("entitlement_request_in_progress"))
        assertEquals(R.string.inline_the_outcome_is_unknown_recover_the_origina_2b7d5d81, com.workpasshub.android.ui.friendlyMessageResource("entitlement_unknown_outcome"))
        assertEquals(R.string.inline_the_saved_request_cannot_be_read_contact_h_45ea8a56, com.workpasshub.android.ui.friendlyMessageResource("entitlement_recovery_unreadable"))
    }
    @Test fun storedUnknownLeaveBlocksNewDraftEvenAfterControllerRestart() = runBlocking { test(this) { h ->
        val draft = LeaveDraft(policyId = "policy", reason = "first", idempotencyKey = "first-request-key")
        val preview = LeavePreview(true, true, policyId = "policy", durationMinutes = 480, previewFingerprint = "seen-days")
        h.backend.postFailure = 503; h.c.submitLeave(draft, preview); h.idle()
        val original = h.journal.pending!!; h.c.clear()
        val refused = runCatching { h.c.submitLeave(draft.copy(idempotencyKey = "new-request-key"), preview) }.exceptionOrNull()
        assertEquals("entitlement_unknown_outcome", refused?.message)
        assertEquals(original, h.journal.pending); assertEquals(1, h.backend.posts)
        h.open(); assertEquals(original, h.c.state.value!!.pending)
    } }
    @Test fun differentControllersReserveFirstRequestBeforeEitherNetworkJobRuns() = runBlocking { test(this) { h ->
        val other = EntitlementController(this, { h.api }, { h.boot }, h.journal, {}, {})
        try {
            val draft = LeaveDraft(policyId = "policy", reason = "first", idempotencyKey = "first-request-key")
            val preview = LeavePreview(true, true, policyId = "policy", durationMinutes = 480, previewFingerprint = "seen-days")
            h.c.submitLeave(draft, preview)
            // runBlocking has not yielded to the network coroutine yet.
            assertEquals("first-request-key", h.journal.pending?.requestKey)
            val refused = runCatching { other.submitLeave(draft.copy(reason = "second", idempotencyKey = "second-request-key"), preview) }.exceptionOrNull()
            assertEquals("entitlement_unknown_outcome", refused?.message)
            h.idle(); assertEquals(1, h.backend.posts); assertNull(h.journal.pending)
        } finally { other.clear() }
    } }
    @Test fun journalWriteConflictRejectsSubmissionBeforeStartingNetwork() = runBlocking { test(this) { h ->
        var saved: PendingEntitlementRequest? = null
        val race = object : EntitlementJournal {
            override fun read(identity: EntitlementIdentity): PendingEntitlementRequest? = null
            override fun write(request: PendingEntitlementRequest) {
                // Simulate another controller winning after the initial read.
                saved = request.copy(data = JsonObject(request.data + ("idempotencyKey" to JsonPrimitive("other-request-key"))))
                throw IllegalStateException("entitlement_unknown_outcome")
            }
            override fun clear(request: PendingEntitlementRequest) { error("Unexpected clear") }
        }
        val other = EntitlementController(this, { h.api }, { h.boot }, race, {}, {})
        try {
            val draft = LeaveDraft(policyId = "policy", reason = "second", idempotencyKey = "second-request-key")
            val preview = LeavePreview(true, true, policyId = "policy", durationMinutes = 480, previewFingerprint = "seen-days")
            val refused = runCatching { other.submitLeave(draft, preview) }.exceptionOrNull()
            assertEquals("entitlement_unknown_outcome", refused?.message)
            assertEquals("other-request-key", saved?.requestKey); assertNull(other.state.value); assertEquals(0, h.backend.posts)
        } finally { other.clear() }
    } }
    @Test fun rosterCapabilityFailureBeforePostCanRecoverAndRetrySameRequest() = runBlocking { test(this) { h ->
        val draft = LeaveDraft(policyId = "policy", reason = "synthetic", startOn = "2030-01-07", endOn = "2030-01-07", idempotencyKey = "roster-preflight-key")
        val capability = LeaveFormatCapabilities(fixedAvailable = true, rosterRead = true, rosterSubmit = true, companyId = "company", userId = "user", rosterPolicyIds = listOf("policy"))
        val preview = LeavePreview(managed = true, canSubmit = true, calculationMode = "roster", policyId = "policy", durationMinutes = 60, previewFingerprint = "seen-roster", segments = listOf(LeaveSegment("2030-01-07", 600, 660, 60, "2030-01-07")))
        h.backend.deny = "capabilities"; h.backend.errorStatus = 503
        h.c.submitLeave(draft, preview, capability, "roster"); h.idle()
        val original = h.journal.pending!!
        assertEquals("roster-preflight-key", original.requestKey); assertEquals(0, h.backend.posts)
        assertEquals(original, h.c.state.value!!.pending)
        h.backend.deny = null; h.backend.receiptPresent = false
        h.c.recover(); h.idle(); assertTrue(h.c.state.value!!.receiptMissing); assertEquals(original, h.journal.pending)
        h.backend.capability = """{"companyId":"company","userId":"user","supportedFormats":["fixed-v1","roster-v2"],"selectedFormat":"roster-v2","roster":{"read":true,"submit":true,"review":false},"rosterPolicyIds":["policy"]}"""
        h.c.retryOriginal(); h.idle()
        val posted = h.backend.calls.single { it.method == "POST" }
        val body = entitlementJson.parseToJsonElement(posted.body.clone().readUtf8()).jsonObject["data"]!!.jsonObject
        assertEquals(original.requestKey, body["idempotencyKey"]!!.jsonPrimitive.content)
        assertEquals("roster-v2", posted.getHeader("X-WorkPass-Leave-Format"))
        assertEquals(1, h.backend.posts); assertNull(h.journal.pending); assertEquals(1, h.committed)
    } }
    @Test fun committedMutationFollowedByFailedDetailReadRemainsKnownCommitted() = runBlocking { test(this) { h ->
        h.leave(); h.backend.deny = "revocation"; h.backend.errorStatus = 503; h.c.requestRevocation("QA known write"); h.idle()
        assertNull(h.journal.pending); assertNull(h.c.state.value!!.revocation); assertEquals("committed", h.c.state.value!!.message); assertNotNull(h.c.state.value!!.error); assertEquals(1, h.backend.posts)
    } }
    @Test fun refundBlockerStopsApprovalButAuthorizedRejectionStillPosts() = runBlocking { test(this) { h ->
        h.backend.revocationValue = revocation.replace("\"canReview\":false", "\"canReview\":true").replace("\"blockers\":[]", "\"blockers\":[\"Approved payroll must be resolved first.\"]")
        h.c.revocation("revocation"); h.idle(); assertTrue(h.c.state.value!!.revocation!!.canReview)
        h.c.decideRevocation("approved", "QA refund attempt"); delay(20); assertEquals(0, h.backend.posts); assertNull(h.journal.pending)
        h.c.decideRevocation("rejected", "QA refusal while payroll remains frozen"); h.idle()
        val body = entitlementJson.parseToJsonElement(h.backend.calls.single { it.method == "POST" }.body.clone().readUtf8()).jsonObject
        assertEquals("revocation.review", body["action"]!!.jsonPrimitive.content); assertEquals("rejected", body["data"]!!.jsonObject["decision"]!!.jsonPrimitive.content)
        assertEquals(1, h.committed)
    } }
}
