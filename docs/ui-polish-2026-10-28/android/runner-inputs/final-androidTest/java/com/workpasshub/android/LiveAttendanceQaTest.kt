package com.workpasshub.android

import android.view.accessibility.AccessibilityNodeInfo
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.workpasshub.android.data.*
import com.workpasshub.android.data.attendance.*
import com.workpasshub.android.ui.*
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/** Separate runner invocations intentionally span an actual app force-stop and disabled networking. */
@RunWith(AndroidJUnit4::class)
class LiveAttendanceQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private val controller get() = model.attendanceController
    private val app get() = compose.activity.application as WorkPassApplication
    private val proof get() = File(compose.activity.filesDir, "m2b-qa-proof.json")
    private val baseline get() = File(compose.activity.filesDir, "m2b-qa-baseline.json")
    private fun tag(value: String) = compose.onNodeWithTag(value)
    private fun text(en: String, zh: String) = attendanceText(en, zh)
    private fun scroll(container: String, target: String) { tag(container).performScrollToNode(hasTestTag(target)) }
    private fun idle() {
        compose.waitUntil(90000) { !model.state.value.loading && !model.state.value.busy && controller.state.value?.loading != true }
        assertNull(model.state.value.error); assertNull(controller.state.value?.error)
    }
    private fun open() {
        qa.waitFor(R.string.home); qa.idle()
        val label = text("Attendance · clock / break / corrections", "原始考勤 · 打卡 / 休息 / 补卡")
        tag("home-list").performScrollToNode(hasText(label)); compose.onNodeWithText(label).performClick(); idle()
    }
    private fun nativeDenyIfPresent() {
        val automation = InstrumentationRegistry.getInstrumentation().uiAutomation
        repeat(15) {
            val root = automation.rootInActiveWindow
            val node = listOf("com.android.permissioncontroller", "com.android.packageinstaller").firstNotNullOfOrNull { pkg -> listOf("permission_deny_button", "permission_deny_and_dont_ask_again_button").firstNotNullOfOrNull { id -> root?.findAccessibilityNodeInfosByViewId("$pkg:id/$id")?.firstOrNull() } }
            if (node != null) { node.performAction(AccessibilityNodeInfo.ACTION_CLICK); return }
            if (controller.state.value?.loading == true) return
            Thread.sleep(150)
        }
    }
    private fun record(kind: String, deny: Boolean = false) {
        val countBefore = rows().size
        tag("attendance-tab-clock").performClick(); idle()
        scroll("attendance-clock", "attendance-$kind"); tag("attendance-$kind").performClick()
        compose.onNodeWithText(text("Continue", "继续")).performClick()
        if (deny) nativeDenyIfPresent()
        idle()
        // A system permission window may dismiss a transient dialog; durable evidence is the assertion.
        compose.waitUntil(15000) { rows().size == countBefore + 1 }
        idle()
        if (controller.state.value?.message != null) compose.onNodeWithText(text("OK", "确定")).performClick()
        tag("attendance-tab-queue").performClick()
        tag("attendance-queue").assertExists()
    }
    private fun allRows(): List<OutboxRecord> {
        val identity = app.attendanceRuntime.coordinator.current()!!.identity
        return app.attendanceRuntime.outbox.list(identity)
    }
    private fun rows(): List<OutboxRecord> {
        val ids = if (baseline.exists()) attendanceJson.parseToJsonElement(baseline.readText()).jsonArray.map { it.jsonPrimitive.content }.toSet() else emptySet()
        return allRows().filter { it.envelope.clientEventId !in ids }
    }
    private fun writeProof() {
        proof.writeText(buildJsonObject {
            put("items", buildJsonArray { rows().forEach { row -> add(buildJsonObject { put("id", row.envelope.clientEventId); put("time", row.input().deviceCapturedAt); put("hash", payloadHash(row.envelope.payload.toString().toByteArray())); put("kind", row.input().kind) }) } })
        }.toString())
    }
    private fun verifyProof(expected: Int) {
        val previous = attendanceJson.parseToJsonElement(proof.readText()).jsonObject.getValue("items").jsonArray
        assertEquals(expected, previous.size)
        val current = rows()
        previous.forEach { item -> val source = item.jsonObject; val row = current.single { it.envelope.clientEventId == source.getValue("id").jsonPrimitive.content }
            assertEquals(source.getValue("time").jsonPrimitive.long, row.input().deviceCapturedAt)
            assertEquals(source.getValue("hash").jsonPrimitive.content, payloadHash(row.envelope.payload.toString().toByteArray()))
        }
    }
    @Test fun actualOfflineRestartAndRecoveryStages() {
        assumeTrue(qa.args.getString("attendance") == "true")
        when (qa.arg("phase")) {
            "prepare" -> {
                qa.login(); open()
                assertTrue(controller.state.value!!.configuration!!.canRecordOwn)
                assertTrue(controller.state.value!!.sites.items.isNotEmpty())
                assertNull(controller.state.value!!.configuration!!.openClock)
                assertTrue(rows().isEmpty())
                qa.screenshot("m2b-online-own-clock")
            }
            "prepare-next" -> {
                qa.waitFor(R.string.home); qa.idle(); qa.selectCompany(qa.arg("companyName")); open()
                val previous = allRows()
                assertTrue(previous.isNotEmpty()); assertTrue(previous.all { it.state == OutboxState.BLOCKED })
                baseline.writeText(JsonArray(previous.map { JsonPrimitive(it.envelope.clientEventId) }).toString())
                File(compose.activity.getExternalFilesDir(null), "qa-m2b-rejected-protocol-round.json").writeText(buildJsonObject { put("items", buildJsonArray { previous.forEach { row -> add(buildJsonObject { put("id", row.envelope.clientEventId); put("state", row.state.name); put("deviceCapturedAt", row.input().deviceCapturedAt); put("payloadHash", payloadHash(row.envelope.payload.toString().toByteArray())); put("hasPlatform", row.envelope.payload.getValue("device").jsonObject.containsKey("platform")); put("received", row.receiptValue()?.eventId != null) }) } }) }.toString())
                assertNull(controller.state.value!!.configuration!!.openClock); assertTrue(rows().isEmpty())
                tag("attendance-tab-queue").performClick(); idle(); qa.screenshot("m2b-old-protocol-blocked-retained")
            }
            "prepare-language" -> {
                qa.login(); open()
                val previous = allRows()
                assertTrue(previous.all { it.state in listOf(OutboxState.BLOCKED, OutboxState.RECEIVED) })
                baseline.writeText(JsonArray(previous.map { JsonPrimitive(it.envelope.clientEventId) }).toString())
                assertNull(controller.state.value!!.configuration!!.openClock); assertTrue(rows().isEmpty())
                qa.screenshot("m2b-language-online-own-clock")
            }
            "offline-start" -> {
                compose.waitUntil(30000) { controller.state.value?.offline == true }
                assertFalse(app.attendanceRuntime.networkAvailable())
                if (rows().none { it.input().kind == "clock_in" }) record("clock_in", deny = true)
                if (rows().none { it.input().kind == "break_start" }) record("break_start", deny = true)
                assertEquals(listOf("clock_in", "break_start"), rows().map { it.input().kind })
                assertTrue(rows().all { it.state == OutboxState.PENDING && it.envelope.transportMode == "offline" })
                assertTrue(rows().all { it.input().location.status == "denied" })
                writeProof(); qa.screenshot("m2b-offline-two-pending")
            }
            "offline-restart" -> {
                compose.waitUntil(30000) { controller.state.value?.offline == true }
                verifyProof(2)
                tag("attendance-tab-clock").performClick(); idle()
                assertTrue(localAttendanceClock(controller.state.value!!.configuration?.openClock, rows())!!.onBreak)
                qa.screenshot("m2b-restart-on-break")
                record("break_end", deny = true); record("clock_out", deny = true)
                assertEquals(listOf("clock_in", "break_start", "break_end", "clock_out"), rows().map { it.input().kind })
                assertNull(localAttendanceClock(controller.state.value!!.configuration?.openClock, rows()))
                assertTrue(rows().all { it.state == OutboxState.PENDING })
                writeProof(); qa.screenshot("m2b-offline-four-pending")
            }
            "recover" -> {
                qa.waitFor(R.string.home); qa.idle(); qa.selectCompany(qa.arg("companyName")); open()
                compose.waitUntil(90000) { rows().size == 4 && rows().all { it.state == OutboxState.RECEIVED || it.state == OutboxState.BLOCKED || it.state == OutboxState.AUTH_REQUIRED } }
                assertTrue("All new-round events must have durable server receipts: " + rows().map { it.state to it.errorCode }, rows().all { it.state == OutboxState.RECEIVED })
                verifyProof(4)
                val events = runBlocking { rows().map { row -> qa.api().attendanceRead<AttendanceEvent>(qa.arg("companyId"), "event", mapOf("id" to row.receiptValue()!!.eventId)) } }
                assertTrue(events.all { it.source == "offline_manual" && !it.faceVerified })
                assertTrue(events.all { it.original!!.location!!.status == "denied" })
                assertTrue(rows().all { it.receiptValue()!!.disposition in listOf("accepted", "review_required") })
                tag("attendance-tab-queue").performClick(); idle(); qa.screenshot("m2b-recovered-receipts")
                compose.onAllNodesWithText(text("Open server evidence", "查看服务端证据")).onFirst().performClick(); idle()
                tag("attendance-event-detail").assertExists(); qa.screenshot("m2b-original-effective-detail")
                compose.onNodeWithText(text("Back", "返回")).performClick()
                compose.onNodeWithText(text("Back", "返回")).performClick(); qa.idle()
                val other = runBlocking { qa.api().bootstrap(qa.arg("companyId")).companies.first { it.id != qa.arg("companyId") } }
                qa.selectCompany(other.name); assertNull(controller.state.value)
                assertNotEquals(qa.arg("companyId"), app.attendanceRuntime.coordinator.current()?.identity?.companyId)
                qa.selectCompany(qa.arg("companyName")); open(); tag("attendance-tab-queue").performClick(); idle(); assertEquals(4, rows().size)
                qa.screenshot("m2b-return-own-queue")
                compose.onNodeWithText(text("Back", "返回")).performClick(); qa.idle(); qa.logout()
                assertNull(app.attendanceRuntime.coordinator.current()); assertNull(app.attendanceRuntime.cache.read(qa.api().server.toString()))
            }
            else -> error("Unknown isolated attendance phase")
        }
    }
}
