package com.workpasshub.android

import android.content.Context
import com.workpasshub.android.data.Bootstrap
import com.workpasshub.android.data.LeaveBalances
import com.workpasshub.android.data.LeaveRequest
import com.workpasshub.android.data.SessionStore
import com.workpasshub.android.data.payroll.PayrollDetail
import kotlinx.serialization.json.*

/** Test-owned comparison data only; credentials and cookies remain in production storage. */
internal class LanguageMatrixCheckpoint(context: Context) {
    private val preferences = context.getSharedPreferences("workpass_qa_language_matrix", Context.MODE_PRIVATE)
    private val store = SessionStore(context, "workpass_qa_language_matrix")
    fun read(): JsonObject? {
        val present = preferences.contains("checkpoint")
        val value = store.get("checkpoint")
        check(!present || value != null) { "Unreadable language matrix checkpoint" }
        return value?.let { Json.parseToJsonElement(it).jsonObject }
    }
    fun write(value: JsonObject) = store.putDurable("checkpoint", value.toString())
    fun remove() = store.putDurable("checkpoint", null)
}

internal fun matrixIdentity(boot: Bootstrap): JsonObject = buildJsonObject {
    val company = requireNotNull(boot.company)
    val membership = requireNotNull(boot.membership)
    val profile = requireNotNull(boot.profile)
    require(boot.user.id.isNotBlank() && company.id.isNotBlank() && membership.id.isNotBlank())
    require(profile.id.isNotBlank() && profile.id == membership.personId)
    put("userId", boot.user.id); put("companyId", company.id)
    put("membershipId", membership.id); put("personId", profile.id)
}

private fun JsonObject.only(vararg keys: String): JsonObject = JsonObject(filterKeys { it in keys })

/** Excludes observedAt and display labels; retains monetary, status and Gregorian period facts. */
internal fun matrixPayrollSnapshot(detail: PayrollDetail): JsonObject = buildJsonObject {
    Json.encodeToJsonElement(detail).jsonObject.only(
        "id", "version", "mode", "personId", "period", "status", "totals", "approvedAt",
        "publicationStatus", "publicationId", "publicationVersion", "publishedAt", "acknowledgedAt",
        "periodDetails", "allocationCount", "paymentCount", "lineCount", "sourceCount", "provenanceCount", "sliceCount",
        "calculationId", "calculationRevision", "replacesPayrollId", "replacedByPayrollId",
    ).forEach { (key, value) -> put(key, value) }
    put("currentPayment", Json.encodeToJsonElement(detail.currentPayment).jsonObject.only(
        "paidCents", "bankReservedCents", "outstandingCents", "availableToPayCents", "status",
    ))
    detail.windowPeriod?.let { put("windowPeriod", Json.encodeToJsonElement(it)) }
}

/** The specified balance and entire own-request set, never a claimed pinned application. */
internal fun matrixLeaveSnapshot(requests: List<LeaveRequest>, balances: LeaveBalances, policyId: String): JsonObject = buildJsonObject {
    val balance = balances.items.single { it.policyId == policyId }
    require(balance.personId == balances.personId && balance.year == balances.year)
    put("balance", Json.encodeToJsonElement(balance).jsonObject.only(
        "personId", "policyId", "policyKey", "year", "dailyMinutes", "grantedMinutes", "accruedMinutes",
        "adjustedMinutes", "reservedMinutes", "usedMinutes", "accrualDueMinutes", "availableMinutes", "version",
    ))
    put("ledger", JsonArray(balance.ledger.sortedBy { it.id }.map {
        Json.encodeToJsonElement(it).jsonObject.only("id", "kind", "minutes", "requestId", "createdAt")
    }))
    put("requests", JsonArray(requests.sortedBy { it.id }.map { request -> buildJsonObject {
        Json.encodeToJsonElement(request).jsonObject.only(
            "id", "personId", "leaveType", "startOn", "endOn", "status", "version", "createdAt", "managed",
            "policyId", "durationMinutes", "dailyMinutes", "unit", "currentStep", "stepCount", "workflowRevision", "policyRevision",
        ).forEach { (key, value) -> put(key, value) }
        put("stages", JsonArray(request.stages.map { stage -> buildJsonObject {
            put("index", stage.index); put("mode", stage.mode); put("status", stage.status)
            put("approvers", JsonArray(stage.approvers.map {
                Json.encodeToJsonElement(it).jsonObject.only("userId", "decision", "decidedAt")
            }))
        } }))
    } }))
}
