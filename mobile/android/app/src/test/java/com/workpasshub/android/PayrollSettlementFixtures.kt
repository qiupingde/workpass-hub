package com.workpasshub.android

import com.workpasshub.android.data.*
import com.workpasshub.android.data.payroll.*
import com.workpasshub.android.ui.payroll.*
import kotlinx.coroutines.CoroutineScope
import kotlinx.serialization.json.*
import okhttp3.CookieJar
import okhttp3.mockwebserver.*
import java.net.InetAddress
import java.util.concurrent.CopyOnWriteArrayList

internal object PayrollFixtures {
    fun boot(person: String = "person", role: String = "employee") = Bootstrap(User("user"), company = Company("company", "Synthetic payroll company"), membership = Membership("member", role, person), permissions = if (role == "finance") listOf("self.read", "finance.read") else listOf("self.read"), capabilities = Capabilities(canReadPayroll = true))
    val configuration = PayrollConfiguration("person", "Asia/Singapore", "SGD", true, false, false, false, false, false, false, PayrollLimits(31, 2000, 2000, 50, 100, 50, 100_000_000))
    val total = PayrollTotals("SGD", 10000, 100, 500, 9400)
    fun summary(id: String = "pay", person: String = "person", mode: String = "source", status: String = "approved") = PayrollSummary(id, 1, mode, person, "Synthetic employee", "2026-11", status, total, 1,
        if (mode == "source") "published" else "legacy_visible", if (mode == "source") "pub" else null, if (mode == "source") 3 else null, if (mode == "source") 2 else null, null, null, true)
    val detail: PayrollDetail get() = payrollJson.decodeFromString("""{
      "id":"pay","version":4,"mode":"source","personId":"person","personName":"Synthetic employee","period":"2026-11","status":"approved",
      "totals":{"currency":"SGD","grossCents":10000,"otherDeductionsCents":100,"allocatedCents":500,"netCents":9400},
      "approvedAt":1,"publicationStatus":"published","publicationId":"pub","publicationVersion":3,"publishedAt":2,"acknowledgedAt":null,"canOpenRecord":true,
      "projection":"employee","sourceCurrent":false,"calculationId":"calc","calculationRevision":2,"sourceFingerprint":"frozen",
      "periodDetails":{"key":"2026-11","startOn":"2026-11-01","endOn":"2026-11-30","timezone":"Asia/Singapore"},
      "frozenIdentity":{"companyName":"Saved company","personName":"Saved employee","personCode":"SYN-1","beneficiary":null},"leaveSnapshot":null,
      "allocationCount":1,"paymentCount":2,"currentPayment":{"observedAt":123,"paidCents":2000,"bankReservedCents":1000,"outstandingCents":7400,"availableToPayCents":6400,"status":"partially_paid","canRecordPayment":false,"canOpenPaymentRecords":true},
      "publication":{"id":"pub","version":9,"revision":2,"contentVersion":3,"payrollId":"pay","calculationId":"calc","status":"published","publishedAt":2,"withdrawnAt":null,"acknowledgement":null,"canAcknowledge":true,"canWithdraw":false},
      "employeeNote":"Synthetic employee note","managementNote":null,"intent":null,"replacesPayrollId":null,"replacedByPayrollId":null,
      "lineCount":1,"sourceCount":1,"provenanceCount":0,"sliceCount":0,"issueCodes":[],"canRefresh":false,"canApprove":false,"canAllocate":false,"canVoid":false,"canVoidAndReopen":false,"canPublish":false,"canReadSources":true
    }""")
    val line = PayrollLine("calculated", "line", "line-key", "Synthetic normal minutes", "earning", "normal_time", 10000, "minute", PayrollExactFraction("95", "1"), PayrollRate("SGD", 2000, PayrollFraction(60, 1)), "half_up", PayrollExactFraction("9500", "3"), listOf("2026-11-01"), 1, emptyList(), "Explicit synthetic rate", null)
    val source = PayrollSource(PayrollSourceReference("time-key", "timesheet", "time", 2, "Synthetic approved timesheet", "2026-11-01", listOf("2026-11-01"), true), true, listOf("time-minutes"), PayrollCanonicalMinutes(95, 0), null, null, null, emptyList())
    fun <T> page(items: List<T>, number: Int = 1, total: Int = items.size) = PayrollPage(items, total, number, 20)
    fun v4Summary(row: PayrollSummary): JsonObject = JsonObject(v2(payrollJson.encodeToJsonElement(row)).jsonObject + mapOf("settlementRepresentation" to JsonPrimitive("published_financial_v4"), "publicVersionBasis" to JsonPrimitive("payroll_publication_revision"), "version" to JsonPrimitive(2)))
    fun v4Detail(row: PayrollDetail): JsonObject {
        val payment = row.currentPayment.copy(paidCents = null, bankReservedCents = null, outstandingCents = null, availableToPayCents = null, status = "unavailable", canOpenPaymentRecords = false)
        return JsonObject(v2(payrollJson.encodeToJsonElement(row.copy(currentPayment = payment, paymentCount = null))).jsonObject + mapOf("settlementRepresentation" to JsonPrimitive("published_financial_v4"), "publicVersionBasis" to JsonPrimitive("payroll_publication_revision"), "version" to JsonPrimitive(row.publication?.revision ?: 2), "paymentCountAsOf" to JsonNull, "publishedFinancialSnapshot" to JsonNull))
    }
    inline fun <reified T> v4Page(rows: PayrollPage<T>, publicList: Boolean = false): JsonObject {
        val fields = mutableMapOf<String, JsonElement>("settlementRepresentation" to JsonPrimitive("published_financial_v4"))
        if (publicList) { fields["publicVersionBasis"] = JsonPrimitive("payroll_publication_revision"); fields["unsupportedLegacyCount"] = JsonPrimitive(0) }
        else fields["sectionReadStamp"] = sectionStamp()
        return JsonObject(payrollJson.encodeToJsonElement(rows).jsonObject + fields)
    }
    fun sectionStamp() = buildJsonObject { put("payrollId", "pay"); put("calculationId", "calc"); put("publicationId", "pub"); put("publicationContentVersion", 3) }
    fun error(code: Int) = MockResponse().setResponseCode(code).setBody("""{"code":-1,"message":"private server explanation must not be shown"}""")
    // Existing semantic regressions now travel over V2's explicit old-month projection.
    // This is a test fixture transformation, never a production fallback/deserializer.
    fun v2(value: JsonElement): JsonElement {
        if (value is JsonArray) return JsonArray(value.map(::v2))
        if (value !is JsonObject) return value
        val row = value.toMutableMap()
        if (value["canReadMine"] != null) {
            row["representation"] = JsonPrimitive("payroll_windows_v2")
            row["supportedKinds"] = buildJsonArray { add("regular") }; row["allowancePosting"] = buildJsonArray { add("month_end") }
            row["limits"] = JsonObject(value["limits"]!!.jsonObject + mapOf("maxNaturalMonths" to JsonPrimitive(3), "maxMonthlyComponentCents" to JsonPrimitive(3_100_000_000L)))
        }
        if (value["period"] is JsonPrimitive && value["mode"] != null) {
            val month = java.time.YearMonth.parse(value["period"]!!.jsonPrimitive.content)
            val legacy = value["mode"]!!.jsonPrimitive.content == "legacy_manual"
            row["representation"] = JsonPrimitive("payroll_windows_v2")
            row["period"] = payrollJson.encodeToJsonElement(PayrollWindowPeriod(if (legacy) "legacy_month" else "source_month", null, month.atDay(1).toString(), month.atEndOfMonth().toString(), month.toString(), null, listOf(month.toString()), "Asia/Singapore", null))
            row.remove("periodDetails")
            if (value["projection"] != null) { row["roundingAllocationCount"] = JsonPrimitive(0); row["deferredAllowanceCount"] = JsonPrimitive(0); row["voidBlockerCodes"] = JsonArray(emptyList()) }
        }
        value["items"]?.let { row["items"] = v2(it) }
        return JsonObject(row)
    }
    inline fun <reified T> ok(data: T) = MockResponse().setBody("""{"code":0,"data":${v2(payrollJson.encodeToJsonElement(data))}}""")
}
internal class MemoryPayrollJournal : PayrollJournal {
    val rows = mutableMapOf<PayrollSessionIdentity, PendingPayrollAcknowledgement>()
    override fun read(identity: PayrollSessionIdentity) = rows[identity]
    override fun write(request: PendingPayrollAcknowledgement) { request.validate(); check(rows[request.identity] in listOf(null, request)); rows[request.identity] = request }
    override fun clear(request: PendingPayrollAcknowledgement) { check(rows[request.identity] == request); rows.remove(request.identity) }
}
internal class PayrollHarness(scope: CoroutineScope) : AutoCloseable {
    val server = MockWebServer()
    var boot = PayrollFixtures.boot()
    var config = PayrollFixtures.configuration
    var summary = PayrollFixtures.summary()
    var detail = PayrollFixtures.detail
    var expired = 0
    val journal = MemoryPayrollJournal()
    val requests = CopyOnWriteArrayList<RecordedRequest>()
    var custom: ((RecordedRequest) -> MockResponse?)? = null
    val api: WorkPassApi
    val controller: PayrollSettlementController
    init {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                requests.add(request)
                custom?.invoke(request)?.let { return it }
                val url = request.requestUrl!!
                if (request.method != "GET") return PayrollFixtures.error(500)
                return when(url.queryParameter("view")) {
                    "configuration" -> PayrollFixtures.ok(config)
                    "payrolls" -> if (url.queryParameter("scope") == "mine") PayrollFixtures.ok(PayrollFixtures.v4Page(PayrollFixtures.page(listOf(PayrollFixtures.v4Summary(summary))), true)) else PayrollFixtures.ok(PayrollFixtures.page(listOf(summary)))
                    "payroll" -> if (url.queryParameter("scope") == "mine") PayrollFixtures.ok(PayrollFixtures.v4Detail(detail)) else PayrollFixtures.ok(detail)
                    "lines" -> PayrollFixtures.ok(PayrollFixtures.v4Page(PayrollFixtures.page(listOf(PayrollFixtures.line))))
                    "sources" -> PayrollFixtures.ok(PayrollFixtures.v4Page(PayrollFixtures.page(listOf(PayrollFixtures.source))))
                    else -> PayrollFixtures.error(404)
                }
            }
        }
        server.start(InetAddress.getByName("127.0.0.1"), 0)
        api = WorkPassApi("http://127.0.0.1:${server.port}/", CookieJar.NO_COOKIES)
        controller = PayrollSettlementController(scope, { api }, { boot }, journal, { expired++ })
    }
    suspend fun loaded() { controller.open("2026-11")!!.join(); check(controller.state.value?.records != null) { controller.state.value?.error.orEmpty() } }
    suspend fun opened() { loaded(); controller.openSummary(controller.state.value!!.records!!.items.single())!!.join(); check(controller.state.value?.detail != null) { controller.state.value?.error.orEmpty() } }
    override fun close() { controller.clear(); api.cancelRequests(); server.close() }
}
