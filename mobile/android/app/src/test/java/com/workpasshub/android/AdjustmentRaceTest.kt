package com.workpasshub.android

import com.workpasshub.android.data.*
import com.workpasshub.android.data.payroll.*
import com.workpasshub.android.ui.payroll.*
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel
import okhttp3.CookieJar
import org.junit.Assert.*
import org.junit.Test
import java.io.IOException
import kotlin.coroutines.Continuation
import kotlin.coroutines.suspendCoroutine

class AdjustmentRaceTest {
    private class Pending(val month: String, val page: Int, val person: String?, private val continuation: Continuation<PayrollPage<AdjustmentSummary>>) {
        var done = false
        fun complete() = finish(Result.success(PayrollFixtures.page(listOf(AdjustmentFixtures.summary.copy(postingMonth = month, person = AdjustmentFixtures.person.copy(id = person!!))), page)))
        fun fail(e: Exception) = finish(Result.failure(e))
        private fun finish(value: Result<PayrollPage<AdjustmentSummary>>) { if(!done) { done = true; continuation.resumeWith(value) } }
    }
    private class Harness(scope: CoroutineScope) : AutoCloseable {
        var boot = PayrollFixtures.boot()
        var api = WorkPassApi("http://127.0.0.1:3108/", CookieJar.NO_COOKIES)
        var expired = 0
        val queue = Channel<Pending>(Channel.UNLIMITED)
        val pending = mutableListOf<Pending>()
        val c = AdjustmentController(scope, { api }, { boot }, MemoryAdjustmentJournal(), { expired++ }, { _, _, _ -> },
            configurationRead = { _, _ -> AdjustmentFixtures.configuration },
            summariesRead = { _, _, _, month, _, page -> suspendCoroutine { continuation ->
                val p = Pending(month, page, boot.membership?.personId, continuation); pending += p; check(queue.trySend(p).isSuccess)
            } })
        suspend fun next() = withTimeout(2_000) { queue.receive() }
        suspend fun idle() { withTimeout(2_000) { while(c.state.value?.loading == true) yield() } }
        suspend fun loaded() { c.open("2026-12"); next().complete(); idle() }
        override fun close() { c.clear(); pending.filterNot { it.done }.forEach { it.fail(CancellationException("test end")) } }
    }
    @Test fun noncooperativeOldMonthResponseCannotReplaceNewMonth() = runBlocking {
        Harness(this).use { h -> h.c.open("2026-12"); val old = h.next(); h.c.open("2027-01"); h.next().complete(); h.idle(); old.complete(); yield(); assertEquals("2027-01", h.c.state.value!!.records!!.items.single().postingMonth) }
    }
    @Test fun obsoleteUnauthorizedDoesNotExpireAnotherAccount() = runBlocking {
        Harness(this).use { h -> h.c.open("2026-12"); val old = h.next(); h.boot = h.boot.copy(user = User("new-user")); h.c.open("2026-12"); h.next().complete(); h.idle(); old.fail(ApiException("unauthorized", 401)); yield(); assertEquals(0, h.expired); assertNotNull(h.c.state.value!!.records) }
    }
    @Test fun eachIdentityChangeDiscardsInFlightFinancialData() = runBlocking {
        val mutations: List<(Harness) -> Unit> = listOf(
            { it.boot = it.boot.copy(user = User("other")) }, { it.boot = it.boot.copy(company = Company("other", "Other company")) },
            { it.boot = it.boot.copy(membership = it.boot.membership!!.copy(id = "other")) }, { it.boot = it.boot.copy(membership = it.boot.membership!!.copy(personId = "other")) },
            { it.boot = it.boot.copy(membership = it.boot.membership!!.copy(role = "hr")) }, { it.boot = it.boot.copy(permissions = emptyList()) },
            { it.boot = it.boot.copy(capabilities = it.boot.capabilities.copy(canReadPayroll = false)) }, { it.api = WorkPassApi("http://127.0.0.1:3109/", CookieJar.NO_COOKIES) },
        )
        for(mutate in mutations) Harness(this).use { h -> h.c.open("2026-12"); val old = h.next(); mutate(h); old.complete(); yield(); h.idle(); assertNull(h.c.state.value) }
    }
    @Test fun closeCannotBeUndoneByLateErrorOrSuccess() = runBlocking {
        Harness(this).use { h -> h.c.open("2026-12"); val old = h.next(); h.c.clear(); old.fail(ApiException("unauthorized", 401)); yield(); assertNull(h.c.state.value); assertEquals(0, h.expired) }
    }
    @Test fun refreshClearsNumbersBeforeAwaitAndDoesNotRestoreOnNetworkFailure() = runBlocking {
        Harness(this).use { h -> h.loaded(); h.c.refresh(); assertNull(h.c.state.value!!.records); h.next().fail(IOException("synthetic")); h.idle(); assertNull(h.c.state.value!!.records); assertEquals("network_error", h.c.state.value!!.error) }
    }
    @Test fun page403ClearsConfigurationWithoutBroadFallbackRead() = runBlocking {
        Harness(this).use { h -> h.loaded(); h.c.list(2); assertNull(h.c.state.value!!.records); h.next().fail(ApiException("private", 403)); h.idle(); assertNull(h.c.state.value!!.configuration); assertEquals("payroll_unavailable", h.c.state.value!!.error) }
    }
}
