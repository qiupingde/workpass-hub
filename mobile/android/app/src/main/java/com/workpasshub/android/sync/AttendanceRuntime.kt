package com.workpasshub.android.sync

import android.content.Context
import androidx.work.*
import com.workpasshub.android.BuildConfig
import com.workpasshub.android.WorkPassApplication
import com.workpasshub.android.data.*
import com.workpasshub.android.data.attendance.*
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.*
import java.util.UUID
import java.util.concurrent.TimeUnit

/** Owns identity transitions, durable evidence and background transport. No location or face capture here. */
class AttendanceRuntime(private val context: Context, private val store: SessionStore, val outbox: AttendanceOutbox = AttendanceOutbox(context), private val autoSchedule: Boolean = true) {
    val coordinator = ActiveIdentityCoordinator()
    val cache = OfflineIdentityCache(store)
    private val mutex = Mutex()
    private val mutableContext = MutableStateFlow<OfflineAttendanceContext?>(null)
    val activeContext = mutableContext.asStateFlow()
    private val issue = MutableStateFlow<String?>(null)
    val syncIssue = issue.asStateFlow()
    fun networkAvailable(): Boolean {
        val manager = context.getSystemService(android.net.ConnectivityManager::class.java)
        val capabilities = manager.getNetworkCapabilities(manager.activeNetwork) ?: return false
        return capabilities.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_INTERNET)
    }
    val installationId: String get() = synchronized(this) { store.get("attendance.installation") ?: UUID.randomUUID().toString().also { store.putDurable("attendance.installation", it) } }

    fun restore(server: String): OfflineAttendanceContext? {
        if (coordinator.current() != null) return mutableContext.value
        val saved = cache.read(server) ?: return null
        if (!WorkPassApi(store, server, BuildConfig.DEBUG).hasStoredCookies()) { cache.clear(); return null }
        coordinator.activate(saved.identity, false); mutableContext.value = saved
        return saved
    }
    @Synchronized fun pause(clearCache: Boolean = true) {
        coordinator.pause(); mutableContext.value = null; issue.value = null
        if (clearCache) cache.clear()
        if (autoSchedule) WorkManager.getInstance(context).cancelAllWorkByTag("attendance-upload")
    }
    @Synchronized fun bind(boot: Bootstrap, api: WorkPassApi) {
        val company = boot.company ?: return pause()
        val personId = boot.membership?.personId ?: return pause()
        val identity = AttendanceIdentity(api.server.toString(), boot.user.id, company.id, personId)
        val old = mutableContext.value?.takeIf { it.identity == identity } ?: cache.read(identity.server)?.takeIf { it.identity == identity }
        val lease = coordinator.current()?.takeIf { it.identity == identity } ?: coordinator.activate(identity, true)
        coordinator.markVerified(lease)
        val next = OfflineAttendanceContext(identity, company.name, boot.profile?.fullName ?: boot.user.name, company.timezone, System.currentTimeMillis(), old?.sites ?: emptyList(), old?.manualActions ?: emptyList(), old?.configuration, old?.siteDetails ?: emptyList())
        cache.save(next); mutableContext.value = next; issue.value = null
        schedule(identity)
    }
    @Synchronized fun update(configuration: AttendanceConfiguration, sites: List<AttendanceSite>? = null) {
        val current = mutableContext.value ?: return
        if ((current.configuration?.serverNow ?: 0) > configuration.serverNow) return
        if (configuration.personId != current.identity.personId) { pause(); issue.value = "identity_changed"; return }
        val next = current.copy(timezone = configuration.timezone, configuration = configuration,
            manualActions = if (configuration.canRecordOwn && configuration.manualEnabled && configuration.offlineEnabled) listOf("clock_in", "clock_out", "break_start", "break_end") else emptyList(),
            sites = sites?.map { CachedAttendanceSite(it.id, it.name) } ?: current.sites, siteDetails = sites ?: current.siteDetails)
        cache.save(next); mutableContext.value = next
    }
    fun schedule(identity: AttendanceIdentity? = coordinator.current()?.identity) {
        if (identity == null || !autoSchedule) return
        val request = OneTimeWorkRequestBuilder<AttendanceUploadWorker>()
            .setInputData(workDataOf("scope" to identity.scopeKey))
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS).addTag("attendance-upload").build()
        WorkManager.getInstance(context).enqueueUniqueWork("attendance-${identity.scopeKey}", ExistingWorkPolicy.APPEND_OR_REPLACE, request)
    }
    suspend fun enqueue(event: AttendanceEventInput, offline: Boolean): OutboxRecord = withContext(Dispatchers.IO) {
        val lease = coordinator.current() ?: throw ApiException("sign_in_required", 401)
        coordinator.withLease(lease) {
            require(event.expectedPersonId == lease.identity.personId)
            outbox.enqueue(OutboxEnvelope(lease.identity, event.clientEventId, event.clientSessionId, event.deviceCapturedAt, event.fields(), if (offline) "offline" else "live")).also { schedule(lease.identity) }
        }
    }

    /** true = no transport retry needed. Receipt disposition remains independent. */
    suspend fun drain(scopeKey: String): Boolean = mutex.withLock {
        val lease = coordinator.current()?.takeIf { it.identity.scopeKey == scopeKey } ?: return@withLock true
        withContext(Dispatchers.IO) {
            coordinator.withLease(lease) {
                outbox.resume(lease.identity, includeAuthRequired = true)
                val api = WorkPassApi(store, lease.identity.server, BuildConfig.DEBUG)
                val pending = outbox.list(lease.identity).filter { it.state == OutboxState.PENDING }
                if (pending.isEmpty()) return@withLease true
                try {
                    val boot = api.bootstrap(lease.identity.companyId)
                    if (boot.user.id != lease.identity.userId || boot.company?.id != lease.identity.companyId || boot.membership?.personId != lease.identity.personId) {
                        pending.forEach { outbox.finish(lease.identity, it.envelope.clientEventId, OutboxState.BLOCKED, "identity_changed") }
                        cache.clear(); issue.value = "identity_changed"; return@withLease true
                    }
                    coordinator.markVerified(lease)
                    var retry = false
                    var index = 0
                    while (index < pending.size) {
                        coordinator.requireCurrent(lease)
                        val first = pending[index]
                        val batch = if (first.envelope.transportMode == "live") listOf(first) else pending.drop(index).takeWhile { it.envelope.transportMode == "offline" }.take(20)
                        val sending = batch.filter { outbox.markSending(lease.identity, it.envelope.clientEventId) }
                        index += batch.size
                        if (sending.isEmpty()) continue
                        try {
                            val result = if (first.envelope.transportMode == "live") api.attendanceRecord(lease.identity.companyId, first.envelope.payload).let { listOf(it.receipt) to it.openClock }
                                else api.attendanceSync(lease.identity.companyId, sending.map { it.envelope.payload }).let { it.items to it.openClock }
                            coordinator.requireCurrent(lease)
                            val receipts = result.first
                            mutableContext.value?.configuration?.let { update(it.copy(openClock = result.second)) }
                            sending.forEach { row ->
                                val receipt = receipts.singleOrNull { it.clientEventId == row.envelope.clientEventId }
                                when {
                                    receipt == null -> { outbox.finish(lease.identity, row.envelope.clientEventId, OutboxState.PENDING, "invalid_response"); retry = true }
                                    receipt.eventId != null && receipt.disposition in listOf("accepted", "review_required", "rejected") -> outbox.finish(lease.identity, row.envelope.clientEventId, OutboxState.RECEIVED, receipt = receipt.fields())
                                    receipt.disposition == "not_received" -> { outbox.finish(lease.identity, row.envelope.clientEventId, if (receipt.retryable) OutboxState.PENDING else OutboxState.BLOCKED, receipt.reasonCodes.firstOrNull(), receipt.fields()); retry = retry || receipt.retryable }
                                    else -> { outbox.finish(lease.identity, row.envelope.clientEventId, OutboxState.PENDING, "invalid_response"); retry = true }
                                }
                            }
                        } catch (e: CancellationException) { throw e }
                        catch (e: Exception) {
                            val failure = classifyOutboxFailure((e as? ApiException)?.status ?: 0)
                            val state = when (failure) { OutboxFailure.RETRY -> OutboxState.PENDING; OutboxFailure.AUTH_REQUIRED -> OutboxState.AUTH_REQUIRED; OutboxFailure.BLOCKED -> OutboxState.BLOCKED }
                            sending.forEach { outbox.finish(lease.identity, it.envelope.clientEventId, state, (e as? ApiException)?.reasonCode ?: if (state == OutboxState.AUTH_REQUIRED) "session_expired" else "request_failed") }
                            issue.value = if (state == OutboxState.AUTH_REQUIRED) "session_expired" else "request_failed"
                            return@withLease failure == OutboxFailure.BLOCKED || failure == OutboxFailure.AUTH_REQUIRED
                        }
                    }
                    val config = api.attendanceConfiguration(lease.identity.companyId)
                    coordinator.requireCurrent(lease); update(config); issue.value = null
                    !retry
                } catch (e: CancellationException) { throw e }
                catch (e: Exception) {
                    val status = (e as? ApiException)?.status ?: 0
                    if (status in listOf(401, 403, 404)) {
                        pending.filter { outbox.find(lease.identity, it.envelope.clientEventId)?.state != OutboxState.RECEIVED }.forEach { outbox.finish(lease.identity, it.envelope.clientEventId, if (status == 401) OutboxState.AUTH_REQUIRED else OutboxState.BLOCKED, if (status == 401) "session_expired" else "identity_changed") }
                        issue.value = if (status == 401) "session_expired" else "identity_changed"
                        true
                    } else { issue.value = "request_failed"; false }
                }
            }
        }
    }
}

class AttendanceUploadWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val app = applicationContext as WorkPassApplication
        val runtime = app.attendanceRuntime
        val server = app.sessionStore.get("server") ?: return Result.success()
        runtime.restore(server)
        val scope = inputData.getString("scope") ?: return Result.failure()
        return try { if (runtime.drain(scope)) Result.success() else Result.retry() }
        catch (e: CancellationException) { throw e }
        catch (_: Exception) { Result.retry() }
    }
}
