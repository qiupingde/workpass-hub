package com.workpasshub.android.ui

import com.workpasshub.android.data.*
import kotlinx.coroutines.Job
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

data class ConflictViewState(
    val companyId: String, val sourceType: String, val sourceId: String, val page: Int = 1,
    val result: ConflictPage? = null, val detail: ConflictRecord? = null,
    val leave: LeaveRequest? = null, val time: Timesheet? = null, val unavailable: Boolean = false,
)

/** Scoped transient state: never shares a detail cache across companies, sign-outs or revoked access. */
class ConflictController(
    private val client: () -> WorkPassApi,
    private val company: () -> String,
    private val run: (suspend () -> Unit) -> Job,
    private val publish: (ConflictViewState?) -> Unit,
) {
    var onWorkLimitOperation: ((com.workpasshub.android.data.worklimit.LimitOperation) -> Unit)? = null
    private var current: ConflictViewState? = null
    private var generation = 0L
    private var job: Job? = null
    private fun set(value: ConflictViewState?) { current = value; publish(value) }
    fun clear() { generation++; job?.cancel(); job = null; set(null) }
    fun open(type: String, id: String) {
        if (type !in listOf("leave", "timesheet") || id.isBlank()) return
        clear(); set(ConflictViewState(company(), type, id)); refresh()
    }
    fun refresh(page: Int = current?.page ?: 1) {
        val state = current ?: return
        val ticket = ++generation
        job?.cancel()
        set(state.copy(page = page, result = null, detail = null, leave = null, time = null, unavailable = false))
        job = run {
            var result = client().conflicts(state.companyId, state.sourceType, state.sourceId, page)
            val lastPage = maxOf(1, result.pages)
            if (page > lastPage && valid(ticket, state.companyId)) {
                // A mutation can remove the last row on the last page. Correct at most once.
                result = client().conflicts(state.companyId, state.sourceType, state.sourceId, lastPage)
            }
            if (valid(ticket, state.companyId)) set(current!!.copy(result = result, page = result.page))
        }
    }
    fun openRecord(record: ConflictRecord) {
        val state = current ?: return
        val records = state.result?.let { it.items + it.source }.orEmpty()
        if (!record.mayOpen || record !in records) return
        val ticket = ++generation
        job?.cancel(); set(state.copy(detail = record, leave = null, time = null, unavailable = false))
        job = run { readDetail(record, ticket, state.companyId) }
    }
    private fun valid(ticket: Long, id: String) = ticket == generation && current?.companyId == id && company() == id
    private suspend fun readDetail(record: ConflictRecord, ticket: Long, id: String) {
        try {
            val leave = if (record.recordType == "leave") client().conflictLeave(id, record.detailScope!!, record.id) else null
            val time = if (record.recordType == "timesheet") client().conflictTimesheet(id, record.id) else null
            if (valid(ticket, id)) set(current!!.copy(leave = leave, time = time, unavailable = leave == null && time == null))
        } catch (error: ApiException) {
            if (error.status !in listOf(403, 404)) throw error
            if (valid(ticket, id)) set(current!!.copy(leave = null, time = null, unavailable = true))
        }
    }
    fun decide(action: String, reason: String) {
        val state = current ?: return
        val target = state.detail ?: return
        val time = state.time
        val leave = state.leave
        val permitted = when (action) {
            "void" -> time?.canVoid == true
            "approve" -> time?.canApprove == true
            "reject" -> time?.canReject == true
            "approved", "rejected" -> leave?.canReview == true
            "cancel" -> leave?.canCancel == true
            else -> false
        }
        if (!permitted || (action in listOf("void", "reject", "approved", "rejected") && reason.isBlank())) return
        if (action=="approve" && time!=null && onWorkLimitOperation!=null) {
            onWorkLimitOperation!!.invoke(com.workpasshub.android.data.worklimit.LimitOperation.from("time.approve",buildJsonObject{put("id",time.id);put("version",time.version);put("reason",reason.trim())}))
            return
        }
        val ticket = ++generation
        job = run {
            try {
                if (time != null) client().command(state.companyId, "time.$action", buildJsonObject {
                    put("id", time.id); put("version", time.version); put("reason", reason.trim())
                    put("idempotencyKey", "android-$action-${time.id}-${time.version}")
                }) else if (leave != null) client().leaveCommand(state.companyId, if (action == "cancel") "cancel" else "review", buildJsonObject {
                    put("id", leave.id); put("version", leave.version)
                    if (action != "cancel") { put("decision", action); put("reason", reason.trim()) }
                })
            } catch (error: ApiException) {
                if (valid(ticket, state.companyId)) {
                    if (error.status in listOf(403, 404)) set(current!!.copy(leave = null, time = null, unavailable = true))
                    else if (error.status == 409) {
                        set(current!!.copy(leave = null, time = null))
                        readDetail(target, ticket, state.companyId)
                    }
                }
                // Unknown outcomes retain the same record version / idempotency key for retry.
                throw error
            }
            if (valid(ticket, state.companyId)) {
                set(current!!.copy(leave = null, time = null, unavailable = false))
                readDetail(target, ticket, state.companyId)
            }
        }
    }
}
