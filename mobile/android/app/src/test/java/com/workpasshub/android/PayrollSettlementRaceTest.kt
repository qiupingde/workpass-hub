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

/** Deliberately non-cooperative reads prove identity/generation guards, not just cancellation. */
class PayrollSettlementRaceTest {
    private class Pending(val month: String, val page: Int, val person: String?, private val continuation: Continuation<PayrollPage<PayrollSummary>>) {
        var done = false
        fun complete() = finish(Result.success(PayrollFixtures.page(listOf(PayrollFixtures.summary().copy(period = month, personId = person!!)), page)))
        fun fail(e: Exception) = finish(Result.failure(e))
        private fun finish(result: Result<PayrollPage<PayrollSummary>>) { if(!done) { done = true; continuation.resumeWith(result) } }
    }
    private class Harness(scope: CoroutineScope) : AutoCloseable {
        var boot = PayrollFixtures.boot()
        var api = WorkPassApi("http://127.0.0.1:3108/", CookieJar.NO_COOKIES)
        var expired = 0
        val queue = Channel<Pending>(Channel.UNLIMITED)
        val pending = mutableListOf<Pending>()
        val c = PayrollSettlementController(scope, { api }, { boot }, MemoryPayrollJournal(), { expired++ },
            configurationRead = { _, _ -> PayrollFixtures.configuration.copy(personId = boot.membership?.personId) },
            summariesRead = { _, _, _, month, _, page -> suspendCoroutine { continuation ->
                val p = Pending(month, page, boot.membership?.personId, continuation); pending += p; check(queue.trySend(p).isSuccess)
            } })
        suspend fun next() = withTimeout(2_000) { queue.receive() }
        suspend fun idle() { withTimeout(2_000) { while(c.state.value?.loading == true) yield() } }
        suspend fun loaded() { c.open("2026-11"); next().complete(); idle() }
        override fun close() { c.clear(); pending.filterNot { it.done }.forEach { it.fail(CancellationException("test end")) } }
    }
    @Test fun cancelledOldMonthSuccessCannotReplaceNewMonthAmounts() = runBlocking {
        Harness(this).use { h ->
            h.c.open("2026-11"); val old = h.next(); h.c.open("2026-12"); val latest = h.next(); latest.complete(); h.idle()
            old.complete(); yield(); assertEquals("2026-12", h.c.state.value!!.month); assertEquals("2026-12", h.c.state.value!!.records!!.items.single().period)
        }
    }
    @Test fun lateOldAccountUnauthorizedCannotExpireTheNewAccount() = runBlocking {
        Harness(this).use { h ->
            h.c.open("2026-11"); val old = h.next(); h.boot = h.boot.copy(user = User("new-user")); h.c.open("2026-11")
            h.next().complete(); h.idle(); old.fail(ApiException("unauthorized", 401)); yield()
            assertEquals("new-user", h.c.state.value!!.identity.userId); assertNotNull(h.c.state.value!!.records); assertEquals(0, h.expired)
        }
    }
    @Test fun everyIdentityBoundaryDiscardsLateDataEvenWithoutStartingAnotherRead() = runBlocking {
        val mutations: List<(Harness) -> Unit> = listOf(
            { it.boot = it.boot.copy(user = User("other")) },
            { it.boot = it.boot.copy(company = Company("other", "Other synthetic company")) },
            { it.boot = it.boot.copy(membership = it.boot.membership!!.copy(id = "other")) },
            { it.boot = it.boot.copy(membership = it.boot.membership!!.copy(personId = "other")) },
            { it.boot = it.boot.copy(membership = it.boot.membership!!.copy(role = "hr")) },
            { it.boot = it.boot.copy(permissions = emptyList()) },
            { it.boot = it.boot.copy(capabilities = it.boot.capabilities.copy(canReadPayroll = false)) },
            { it.boot = it.boot.copy(capabilities = it.boot.capabilities.copy(canReadOwnPayroll = true)) },
            { it.api = WorkPassApi("http://127.0.0.1:3109/", CookieJar.NO_COOKIES) },
        )
        for(mutate in mutations) Harness(this).use { h -> h.c.open("2026-11"); val old = h.next(); mutate(h); old.complete(); yield(); h.idle(); assertNull(h.c.state.value) }
    }
    @Test fun closeAndLateUnauthorizedNeitherReopensNorSignsOut() = runBlocking {
        Harness(this).use { h -> h.c.open("2026-11"); val old = h.next(); h.c.clear(); old.fail(ApiException("unauthorized", 401)); yield(); assertNull(h.c.state.value); assertEquals(0, h.expired) }
    }
    @Test fun refreshClearsAmountsBeforeAwaitAndDoesNotRestoreAfterNetworkFailure() = runBlocking {
        Harness(this).use { h -> h.loaded(); assertNotNull(h.c.state.value!!.records); h.c.refresh(); assertNull(h.c.state.value!!.records); h.next().fail(IOException("synthetic transport failure")); h.idle(); assertNull(h.c.state.value!!.records); assertEquals("network_error", h.c.state.value!!.error) }
    }
    @Test fun pagePermissionFailureCannotRetainPreviousPageAmounts() = runBlocking {
        Harness(this).use { h -> h.loaded(); h.c.list(2); assertNull(h.c.state.value!!.records); h.next().fail(ApiException("private failure", 403)); h.idle(); assertNull(h.c.state.value!!.records); assertNull(h.c.state.value!!.configuration); assertEquals("payroll_unavailable", h.c.state.value!!.error) }
    }
}
