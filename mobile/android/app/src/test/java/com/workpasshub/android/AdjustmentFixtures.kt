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

internal object AdjustmentFixtures {
    val configuration = AdjustmentConfiguration("payroll_adjustments_v3", listOf("revaluation"), false, false, false, false, true, AdjustmentLimits(250, 1000, 50, 100_000_000, 250))
    val effect = AdjustmentEffect("payable", 20000, "SGD")
    val settlement = AdjustmentSettlement("available", 100, 120000, 0, 120000, 100000, 0, 100000, 20000, 0, 20000, 0, 2, false)
    val unavailable = AdjustmentSettlement("unavailable", 100, null, null, null, null, null, null, null, null, null, null, null, false)
    val publication = AdjustmentPublication("pub", 5, 2, "content-hash-exact", "published", 100, null, null, true, false)
    val person = AdjustmentPerson("person", "Synthetic adjustment employee", "SYN-A", "active")
    val summary get() = AdjustmentSummary("payroll_adjustments_v3", "case", 4, "revaluation", "approved", person, "2026-11-01", "2026-11-30", "Asia/Singapore", "2026-12", "2026-12-05", effect, 80, 90, publication)
    val detail get() = AdjustmentDetail("payroll_adjustments_v3", "case", 4, "revaluation", "approved", person, "2026-11-01", "2026-11-30", "Asia/Singapore", "2026-12", "2026-12-05", effect, 80, 90, publication,
        AdjustmentOriginalReference("pay", true), "calc", 1, "", "", null, "Synthetic public explanation", null, 1, 1, settlement, null, false, false, false, false, emptyList())
    val rate = AdjustmentRate(120000, PayrollFraction(30, 1), "half_up")
    val line = AdjustmentLine("line", "original-line", "Synthetic salary", "earning", "monthly_salary", listOf("2026-11-01"), PayrollExactFraction("1", "1"), "day", rate, listOf(AdjustmentRateSegment(listOf("2026-11-01"), PayrollExactFraction("1", "1"), rate)), effect, null, null, "Explicit new synthetic rate", 1)
    inline fun <reified T> ok(data: T) = MockResponse().setBody("""{"code":0,"data":${payrollJson.encodeToJsonElement(data)}}""")
    fun error(code: Int) = MockResponse().setResponseCode(code).setBody("""{"code":-1,"message":"private payload must never appear in UI"}""")
}
internal class MemoryAdjustmentJournal : AdjustmentJournal {
    val rows = mutableMapOf<PayrollSessionIdentity, PendingAdjustmentAcknowledgement>()
    override fun read(identity: PayrollSessionIdentity) = rows[identity]
    override fun write(request: PendingAdjustmentAcknowledgement) { request.validate(); check(rows[request.identity] in listOf(null, request)); rows[request.identity] = request }
    override fun clear(request: PendingAdjustmentAcknowledgement) { check(rows[request.identity] == request); rows.remove(request.identity) }
}
internal class AdjustmentHarness(scope: CoroutineScope) : AutoCloseable {
    val server = MockWebServer()
    var boot = PayrollFixtures.boot()
    var config = AdjustmentFixtures.configuration
    var summary = AdjustmentFixtures.summary
    var detail = AdjustmentFixtures.detail
    var expired = 0
    val journal = MemoryAdjustmentJournal()
    val requests = CopyOnWriteArrayList<RecordedRequest>()
    val originals = mutableListOf<Triple<String, String, String>>()
    var custom: ((RecordedRequest) -> MockResponse?)? = null
    val api: WorkPassApi
    val controller: AdjustmentController
    init {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                requests.add(request); custom?.invoke(request)?.let { return it }
                if(request.method != "GET") return AdjustmentFixtures.error(500)
                return when(request.requestUrl!!.queryParameter("view")) {
                    "configuration" -> AdjustmentFixtures.ok(config)
                    "cases" -> AdjustmentFixtures.ok(PayrollFixtures.page(listOf(summary)))
                    "case" -> AdjustmentFixtures.ok(detail)
                    "lines" -> AdjustmentFixtures.ok(PayrollFixtures.page(listOf(AdjustmentFixtures.line)))
                    "sources" -> AdjustmentFixtures.ok(PayrollFixtures.page(listOf(PayrollFixtures.source)))
                    "publications" -> AdjustmentFixtures.ok(PayrollFixtures.page(listOf(AdjustmentFixtures.publication)))
                    else -> AdjustmentFixtures.error(404)
                }
            }
        }
        server.start(InetAddress.getByName("127.0.0.1"), 0)
        api = WorkPassApi("http://127.0.0.1:${server.port}/", CookieJar.NO_COOKIES)
        controller = AdjustmentController(scope, { api }, { boot }, journal, { expired++ }, { id, readScope, month -> originals += Triple(id, readScope, month) })
    }
    suspend fun loaded() { controller.open("2026-12")!!.join(); check(controller.state.value?.records != null) { controller.state.value?.error.orEmpty() } }
    suspend fun opened() { loaded(); controller.openSummary(controller.state.value!!.records!!.items.single())!!.join(); check(controller.state.value?.detail != null) { controller.state.value?.error.orEmpty() } }
    override fun close() { controller.clear(); api.cancelRequests(); server.close() }
}
