package com.workpasshub.android

import com.workpasshub.android.i18n.inlineText

import android.Manifest
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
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

/** The emulator's explicit Android test provider supplies synthetic coordinates, never a real user's position. */
@RunWith(AndroidJUnit4::class)
class LiveAttendanceGpsQaTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()
    private val qa by lazy { QaUi(compose) }
    private val model by lazy { compose.runOnIdle { ViewModelProvider(compose.activity)[WorkPassViewModel::class.java] } }
    private val controller get() = model.attendanceController
    private val runtime get() = (compose.activity.application as WorkPassApplication).attendanceRuntime
    private fun tag(value: String) = compose.onNodeWithTag(value)
    private fun shell(command: String): String = InstrumentationRegistry.getInstrumentation().uiAutomation.executeShellCommand(command).use { descriptor -> java.io.FileInputStream(descriptor.fileDescriptor).bufferedReader().use { it.readText() } }
    private fun idle() { compose.waitUntil(90000) { !model.state.value.loading && !model.state.value.busy && controller.state.value?.loading != true }; assertNull(model.state.value.error); assertNull(controller.state.value?.error) }
    private fun record(kind: String): OutboxRecord {
        val identity = runtime.coordinator.current()!!.identity
        val before = runtime.outbox.list(identity).map { it.envelope.clientEventId }.toSet()
        shell("cmd location providers set-test-provider-location gps --location 1.300000,103.800000 --accuracy 5")
        tag("attendance-tab-clock").performClick(); idle()
        tag("attendance-clock").performScrollToNode(hasTestTag("attendance-$kind")); tag("attendance-$kind").performClick()
        compose.onNodeWithText(inlineText(R.string.inline_continue_fd19155b)).performClick(); idle()
        compose.waitUntil(30000) { runtime.outbox.list(identity).any { it.envelope.clientEventId !in before } }
        if (controller.state.value?.message != null) compose.onNodeWithText(inlineText(R.string.inline_ok_3215dae8)).performClick()
        compose.waitUntil(60000) { runtime.outbox.list(identity).filter { it.envelope.clientEventId !in before }.all { it.state in listOf(OutboxState.RECEIVED, OutboxState.BLOCKED) } }
        val row = runtime.outbox.list(identity).single { it.envelope.clientEventId !in before }
        assertEquals(OutboxState.RECEIVED, row.state)
        val raw = row.input().location
        assertEquals("available", raw.status); assertEquals(true, raw.mockReported)
        assertEquals(1.3, raw.latitude!!, 0.000001); assertEquals(103.8, raw.longitude!!, 0.000001)
        assertEquals(5.0, raw.accuracyMeters!!, 0.001); assertTrue(raw.ageAtCaptureMs!! >= 0)
        return row
    }
    @Test fun explicitMockLocationIsPreservedAndServerOutcomeIsShown() {
        assumeTrue(qa.args.getString("attendance") == "true")
        assumeTrue(shell("getprop ro.kernel.qemu").trim() == "1")
        val packageName = compose.activity.packageName
        shell("pm grant $packageName ${Manifest.permission.ACCESS_COARSE_LOCATION}")
        shell("pm grant $packageName ${Manifest.permission.ACCESS_FINE_LOCATION}")
        shell("appops set com.android.shell android:mock_location allow")
        shell("cmd location providers add-test-provider gps --requiresSatellite")
        shell("cmd location providers set-test-provider-enabled gps true")
        try {
            qa.login()
            val label = inlineText(R.string.inline_attendance_clock_break_corrections_95be0442)
            tag("home-list").performScrollToNode(hasText(label)); compose.onNodeWithText(label).performClick(); idle()
            assertNull(controller.state.value!!.configuration!!.openClock)
            val row = record("clock_in")
            val event: AttendanceEvent = runBlocking { qa.api().attendanceRead(qa.arg("companyId"), "event", mapOf("id" to row.receiptValue()!!.eventId)) }
            assertEquals(row.input().location, event.original!!.location)
            assertEquals(row.input().deviceCapturedAt, event.original.deviceCapturedAt)
            assertEquals("live_manual", event.source); assertFalse(event.faceVerified)
            assertTrue(event.receivedAt >= event.deviceCapturedAt!!)
            assertTrue(event.location.flags.any { it.contains("mock") })
            tag("attendance-tab-queue").performClick(); idle()
            // The exact id is obtained from the returned receipt; no first-page scan is used.
            compose.runOnIdle { controller.detail(event.id) }; idle()
            tag("attendance-event-detail").assertExists(); qa.screenshot("m2b-synthetic-mock-location-detail")
            File(compose.activity.getExternalFilesDir(null), "qa-m2b-synthetic-gps.json").writeText(buildJsonObject {
                put("synthetic", true); put("provider", "Android test provider on isolated emulator"); put("eventId", event.id)
                put("deviceCapturedAt", event.deviceCapturedAt!!); put("receivedAt", event.receivedAt); put("source", event.source)
                put("disposition", event.disposition); put("faceVerified", event.faceVerified)
                put("location", attendanceJson.encodeToJsonElement(event.original.location)); put("flags", JsonArray(event.location.flags.map { JsonPrimitive(it) }))
            }.toString())
            compose.onNodeWithText(inlineText(R.string.inline_back_5db5cac5)).performClick(); idle()
            if (runtime.activeContext.value?.configuration?.openClock != null) record("clock_out")
            compose.onNodeWithText(inlineText(R.string.inline_back_5db5cac5)).performClick(); qa.idle(); qa.logout()
        } finally {
            shell("cmd location providers remove-test-provider gps")
            shell("appops set com.android.shell android:mock_location default")
        }
    }
}
