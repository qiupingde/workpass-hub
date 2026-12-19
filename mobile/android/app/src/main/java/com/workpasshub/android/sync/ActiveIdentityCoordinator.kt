package com.workpasshub.android.sync

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.job
import kotlinx.serialization.Serializable
import java.security.MessageDigest

@Serializable data class AttendanceIdentity(val server: String, val userId: String, val companyId: String, val personId: String) {
    init { require(listOf(server, userId, companyId, personId).all { it.isNotBlank() && !it.contains('\u0000') }) }
    val scopeKey: String get() = MessageDigest.getInstance("SHA-256").digest(listOf(server, userId, companyId, personId).joinToString("\u0000").toByteArray()).joinToString("") { "%02x".format(it) }
}
data class IdentityLease(val identity: AttendanceIdentity, val epoch: Long)
data class ActiveAttendanceIdentity(val lease: IdentityLease, val verifiedOnline: Boolean)

/** One active identity, shared by UI and workers. Old requests are cancelled before a new lease exists. */
class ActiveIdentityCoordinator {
    private val monitor = Any()
    private var epoch = 0L
    private val jobs = mutableMapOf<Any, Job>()
    private val mutable = MutableStateFlow<ActiveAttendanceIdentity?>(null)
    val state = mutable.asStateFlow()

    fun activate(identity: AttendanceIdentity, verifiedOnline: Boolean): IdentityLease = synchronized(monitor) {
        invalidateLocked()
        IdentityLease(identity, epoch).also { mutable.value = ActiveAttendanceIdentity(it, verifiedOnline) }
    }
    fun pause() = synchronized(monitor) { invalidateLocked() }
    private fun invalidateLocked() {
        epoch++; mutable.value = null
        val previous = jobs.values.toList(); jobs.clear()
        previous.forEach { it.cancel(CancellationException("attendance_identity_changed")) }
    }
    fun current(): IdentityLease? = synchronized(monitor) { mutable.value?.lease }
    fun isCurrent(lease: IdentityLease): Boolean = synchronized(monitor) { mutable.value?.lease == lease }
    fun markVerified(lease: IdentityLease) = synchronized(monitor) {
        if (mutable.value?.lease == lease) mutable.value = ActiveAttendanceIdentity(lease, true)
    }
    fun requireCurrent(lease: IdentityLease) { if (!isCurrent(lease)) throw CancellationException("attendance_identity_changed") }

    suspend fun <T> withLease(lease: IdentityLease, block: suspend () -> T): T {
        val token = Any(); val job = currentCoroutineContext().job
        synchronized(monitor) {
            if (mutable.value?.lease != lease) throw CancellationException("attendance_identity_changed")
            jobs[token] = job
        }
        try { return block().also { requireCurrent(lease) } }
        finally { synchronized(monitor) { jobs.remove(token) } }
    }
}
