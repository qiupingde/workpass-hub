package com.workpasshub.android

import com.workpasshub.android.data.*
import com.workpasshub.android.data.attendance.*
import com.workpasshub.android.location.*
import com.workpasshub.android.sync.AttendanceIdentity
import com.workpasshub.android.ui.localAttendanceClock
import com.workpasshub.android.ui.attendanceLocationDispositionResource
import com.workpasshub.android.ui.attendanceSiteLabel
import com.workpasshub.android.ui.pendingFaceReviewEvent
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.*
import okhttp3.CookieJar
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.*
import org.junit.Test
import java.util.concurrent.TimeUnit
import java.util.UUID

class AttendanceContractTest {
    @Test fun locationDispositionDoesNotMislabelSuccessfulOrAdvisoryAssessment() {
        assertEquals(R.string.attendance_location_no_review_flag, attendanceLocationDispositionResource("ok"))
        assertEquals(R.string.attendance_location_warning, attendanceLocationDispositionResource("warning"))
        assertNull(attendanceLocationDispositionResource("manual_review_required"))
        assertNull(attendanceLocationDispositionResource("unrecognized"))
    }
    @Test fun correctionRejectCapabilityIsBackwardCompatibleAndIndependentOfApproval() {
        val base = """"id":"c","version":1,"personId":"p","personName":"P","businessDate":"2026-11-02","requestedBy":"u","requestedByName":"U","createdAt":1,"status":"pending","reason":"r","sourceFingerprint":"f""""
        val old = attendanceJson.decodeFromString<AttendanceCorrection>("{$base,\"canReview\":true}")
        assertNull(old.canReject); assertTrue(old.canReject ?: old.canReview)
        val stale = attendanceJson.decodeFromString<AttendanceCorrection>("{$base,\"canReview\":false,\"canReject\":true,\"blockedReasonCodes\":[\"source_changed\"]}")
        assertFalse(stale.canReview); assertEquals(true, stale.canReject); assertEquals(listOf("source_changed"), stale.blockedReasonCodes)
    }
    @Test fun pendingFaceClockRemainsDistinctFromAnEffectiveClock() {
        val old = attendanceJson.decodeFromString<AttendanceConfiguration>("{}")
        assertNull(old.pendingFaceClock); assertNull(old.pendingFaceClockAmbiguous)
        val config = attendanceJson.decodeFromString<AttendanceConfiguration>("""{"pendingFaceClock":{"eventId":"event","outcomeVersion":1,"clientSessionId":"session","siteId":"site","siteName":"Site","businessDate":"2026-11-02","receivedAt":123},"pendingFaceClockAmbiguous":false}""")
        assertNull(config.openClock); assertEquals("event", config.pendingFaceClock!!.eventId); assertEquals(false, config.pendingFaceClockAmbiguous)
        val ambiguous = attendanceJson.decodeFromString<AttendanceConfiguration>("""{"pendingFaceClock":null,"pendingFaceClockAmbiguous":true}""")
        assertNull(ambiguous.pendingFaceClock); assertEquals(true, ambiguous.pendingFaceClockAmbiguous)
    }
    @Test fun faceReviewPolicyIsExplicitAndOlderServersRemainUnknown() {
        assertNull(attendanceJson.decodeFromString<AttendanceConfiguration>("{}").faceReviewRequired)
        assertEquals(true, attendanceJson.decodeFromString<AttendanceConfiguration>("""{"faceReviewRequired":true}""").faceReviewRequired)
        assertEquals(false, attendanceJson.decodeFromString<AttendanceConfiguration>("""{"faceReviewRequired":false}""").faceReviewRequired)
    }
    @Test fun effectiveSiteNameNeverFallsBackToDifferentOriginalSite() {
        val event = AttendanceEvent(id = "e", personId = "p", personName = "Worker", siteId = "old", siteName = "Original site", kind = "clock_in", source = "face_verified", receivedAt = 10, timeAuthority = "server", businessDate = "2026-11-02", sessionKey = "s", disposition = "accepted", outcomeVersion = 1, location = AttendanceLocationResult())
        assertEquals("Original site", attendanceSiteLabel("old", event, emptyList()))
        assertNull(attendanceSiteLabel("new", event, emptyList()))
        assertEquals("New site", attendanceSiteLabel("new", event, listOf(AttendanceSite("new", "New site"))))
        assertNull(attendanceSiteLabel("new", event, listOf(AttendanceSite("new", ""))))
    }
    @Test fun actualEventHttpWireContainsEveryRequiredFieldIncludingDefaultPlatform() = runBlocking {
        MockWebServer().use { server ->
            server.start(java.net.InetAddress.getByName("127.0.0.1"), 0)
            val api = WorkPassApi("http://127.0.0.1:${server.port}/", CookieJar.NO_COOKIES)
            val base = input().copy(clientEventId = UUID.randomUUID().toString(), clientSessionId = UUID.randomUUID().toString(), deviceCapturedAt = 1793070000000)
            val samples = listOf(base, base.copy(location = AttendanceLocation("available", 1.3, 103.8, 18.5, 1793069999000, 1000, false)), base.copy(kind = "clock_out", serverClockId = "clock-id", expectedClockVersion = 3))
            for (event in samples) {
                server.enqueue(MockResponse().setBody("""{"code":0,"data":{"receipt":{"clientEventId":"${event.clientEventId}","eventId":"saved","receivedAt":1793070000010,"disposition":"review_required"},"openClock":null}}"""))
                api.attendanceRecord("company", event.fields())
                val request = server.takeRequest(1, TimeUnit.SECONDS)!!
                val envelope = attendanceJson.parseToJsonElement(request.body.readUtf8()).jsonObject
                assertEquals(setOf("companyId", "action", "data"), envelope.keys)
                assertEquals("event.record", envelope.getValue("action").jsonPrimitive.content)
                val wire = envelope.getValue("data").jsonObject
                assertTrue(wire.keys.containsAll(setOf("clientEventId", "clientSessionId", "expectedPersonId", "kind", "siteId", "deviceCapturedAt", "device", "location")))
                UUID.fromString(wire.getValue("clientEventId").jsonPrimitive.content)
                assertEquals(event.clientSessionId, wire.getValue("clientSessionId").jsonPrimitive.content)
                assertEquals("person", wire.getValue("expectedPersonId").jsonPrimitive.content)
                assertEquals(event.kind, wire.getValue("kind").jsonPrimitive.content)
                assertEquals("site", wire.getValue("siteId").jsonPrimitive.content)
                assertFalse(wire.getValue("deviceCapturedAt").jsonPrimitive.isString)
                assertEquals(1793070000000, wire.getValue("deviceCapturedAt").jsonPrimitive.long)
                val device = wire.getValue("device").jsonObject
                assertTrue(device.keys.containsAll(setOf("installationId", "platform")))
                assertEquals("installation-123456", device.getValue("installationId").jsonPrimitive.content)
                assertEquals("android", device.getValue("platform").jsonPrimitive.content)
                val location = wire.getValue("location").jsonObject
                assertEquals(event.location.status, location.getValue("status").jsonPrimitive.content)
                if (event.location.status == "available") {
                    assertTrue(location.keys.containsAll(setOf("latitude", "longitude", "accuracyMeters", "capturedAt", "ageAtCaptureMs", "mockReported")))
                    assertEquals(false, location.getValue("mockReported").jsonPrimitive.boolean)
                } else assertEquals(setOf("status"), location.keys)
                assertEquals(wire.containsKey("serverClockId"), wire.containsKey("expectedClockVersion"))
                assertFalse(wire.values.any { it is JsonNull })
            }
        }
    }
    private val identity = AttendanceIdentity("https://learning.invalid/", "user", "company", "person")
    private fun input(kind: String = "clock_in", at: Long = 1000) = AttendanceEventInput("event-$kind-123456", "session-123456", "person", kind, "site", at, AttendanceDevice("installation-123456"), AttendanceLocation("denied"))
    private fun row(kind: String, sequence: Long, state: OutboxState = OutboxState.PENDING) = OutboxRecord(sequence, OutboxEnvelope(identity, input(kind).clientEventId, input(kind).clientSessionId, input(kind).deviceCapturedAt, input(kind).fields()), state, 0, null, null)
    @Test fun foregroundCapturedFixPreservesMockAndMonotonicAge() {
        val local = LocationEvidence("captured", "approximate", 5000, 20000, 1234, DeviceLocationFix(1.3, 103.8, 120.0, 3766, 18766, true, "gps"))
        val wire = local.toAttendanceLocation()
        assertEquals("available", wire.status); assertEquals(true, wire.mockReported); assertEquals(1234L, wire.ageAtCaptureMs)
        assertEquals(3766L, wire.capturedAt); assertEquals(120.0, wire.accuracyMeters!!, 0.0)
    }
    @Test fun missingPermissionDoesNotFabricateCoordinatesOrProof() {
        val wire = LocationEvidence("denied", "denied", 1000, 100, null).toAttendanceLocation()
        assertEquals("denied", wire.status); assertNull(wire.latitude); assertNull(wire.mockReported)
        assertEquals("unavailable", LocationEvidence("invalid", "precise", 1000, 100, null).toAttendanceLocation().status)
        assertEquals(true, LocationEvidence("invalid", "precise", 1000, 100, null, DeviceLocationFix(1.3, 103.8, 10.0, 1000, 200, true, "gps")).toAttendanceLocation().mockReported)
    }
    @Test fun localFourActionsProjectOnlyPendingEvidenceAndNeverRejectedReceipts() {
        val first = row("clock_in", 1); val rest = row("break_start", 2); val resume = row("break_end", 3); val end = row("clock_out", 4)
        assertFalse(localAttendanceClock(null, listOf(first))!!.onBreak)
        assertTrue(localAttendanceClock(null, listOf(rest, first))!!.onBreak)
        assertFalse(localAttendanceClock(null, listOf(first, rest, resume))!!.onBreak)
        assertNull(localAttendanceClock(null, listOf(first, rest, resume, end)))
        assertNull(localAttendanceClock(null, listOf(first.copy(state = OutboxState.RECEIVED))))
        assertNull(localAttendanceClock(null, listOf(first.copy(state = OutboxState.BLOCKED))))
    }
    @Test fun offlineContinuationRetainsCapturedServerVersionAndCannotCloseAnotherSession() {
        val open = AttendanceOpenClock("clock-123", 4, "session-123456", "site", startedAt = 1000, businessDate = "2026-10-27", timezone = "Asia/Singapore", breakState = "working", canClockOut = true, canStartBreak = true)
        val projected = localAttendanceClock(open, listOf(row("break_start", 2)))!!
        assertEquals(4, projected.serverVersion); assertEquals("clock-123", projected.serverClockId); assertTrue(projected.pending)
        val wrong = row("clock_out", 3).let { it.copy(envelope = it.envelope.copy(payload = input("clock_out").copy(clientSessionId = "other-session").fields())) }
        assertNotNull(localAttendanceClock(open, listOf(wrong)))
    }
    @Test fun liveRetrySerializationRetainsModeOriginalIdAndTimeAcrossRestart() {
        val original = OutboxEnvelope(identity, input().clientEventId, input().clientSessionId, 1000, input().fields(), "live")
        val restored = attendanceJson.decodeFromString<OutboxEnvelope>(attendanceJson.encodeToString(original))
        assertEquals(original, restored); assertEquals("live", restored.transportMode)
        assertEquals(1000L, restored.payload.getValue("deviceCapturedAt").jsonPrimitive.long)
    }
    @Test fun successfulHttpSyncStillExposesRejectedAndNotReceivedItems() = runBlocking {
        MockWebServer().use { server ->
            server.start(java.net.InetAddress.getByName("127.0.0.1"), 0)
            server.enqueue(MockResponse().setBody("""{"code":0,"data":{"items":[{"clientEventId":"e1","eventId":"saved-e1","receivedAt":42,"disposition":"review_required","reasonCodes":["location_review_required"]},{"clientEventId":"e2","eventId":"saved-e2","receivedAt":42,"disposition":"rejected"},{"clientEventId":"e3","eventId":null,"disposition":"not_received","reasonCodes":["upload_not_committed"],"retryable":true}],"openClock":null}}"""))
            val result = WorkPassApi("http://127.0.0.1:${server.port}/", CookieJar.NO_COOKIES).attendanceSync("company", listOf(input().fields()))
            assertEquals(listOf("review_required", "rejected", "not_received"), result.items.map { it.disposition })
            assertNull(result.items.last().eventId); assertTrue(result.items.last().retryable); assertNull(result.openClock)
            val request = server.takeRequest(1, TimeUnit.SECONDS)!!
            val body = attendanceJson.parseToJsonElement(request.body.readUtf8()).jsonObject
            assertEquals("event.sync", body.getValue("action").jsonPrimitive.content)
            assertEquals(input().fields(), body.getValue("data").jsonObject.getValue("events").jsonArray.single())
        }
    }
    @Test fun exactEvidenceReadDoesNotInventMonthOrEnumerateFirstPage() = runBlocking {
        MockWebServer().use { server ->
            server.start(java.net.InetAddress.getByName("127.0.0.1"), 0)
            server.enqueue(MockResponse().setBody("""{"code":0,"data":{"id":"precise-id"}}"""))
            val result: JsonObject = WorkPassApi("http://127.0.0.1:${server.port}/", CookieJar.NO_COOKIES).attendanceRead("company", "event", mapOf("id" to "precise-id"))
            assertEquals("precise-id", result.getValue("id").jsonPrimitive.content)
            val url = server.takeRequest(1, TimeUnit.SECONDS)!!.requestUrl!!
            assertEquals("precise-id", url.queryParameter("id")); assertNull(url.queryParameter("month")); assertNull(url.queryParameter("page"))
        }
    }
    @Test fun faceMatchWithLocationReviewDoesNotDeserializeAsClockSuccess() {
        val result = attendanceJson.decodeFromString<FaceResult>("""{"accepted":false,"matched":true,"identityVerification":{"accepted":true,"matched":true},"attendance":{"receipt":{"clientEventId":"face-event","eventId":"stored","receivedAt":10,"disposition":"review_required","reasonCodes":["location_review_required"]},"openClock":null}}""")
        assertTrue(result.matched); assertFalse(result.accepted); assertEquals("review_required", result.attendance!!.receipt.disposition)
        assertEquals("stored", pendingFaceReviewEvent(result))
        assertNull(pendingFaceReviewEvent(result.copy(attendance = result.attendance!!.copy(receipt = result.attendance!!.receipt.copy(disposition = "accepted")))))
        assertNull(pendingFaceReviewEvent(result.copy(attendance = result.attendance!!.copy(receipt = result.attendance!!.receipt.copy(eventId = null)))))
        assertNull(pendingFaceReviewEvent(result.copy(attendance = result.attendance!!.copy(receipt = result.attendance!!.receipt.copy(eventId = " ")))))
        assertNull(pendingFaceReviewEvent(result.copy(attendance = null)))
    }
    @Test fun attachmentSizeAndMimeFailBeforeAnyRequest() = runBlocking {
        val api = WorkPassApi("http://127.0.0.1:1/", CookieJar.NO_COOKIES)
        assertTrue(runCatching { api.uploadAttendanceFile("c", "p", "2026-10-27", "correction", "upload-123", "x.pdf", "application/pdf", ByteArray(3145729)) }.exceptionOrNull() is IllegalArgumentException)
        assertTrue(runCatching { api.uploadAttendanceFile("c", "p", "2026-10-27", "correction", "upload-123", "x.html", "text/html", byteArrayOf(1)) }.exceptionOrNull() is IllegalArgumentException)
    }
    @Test fun savedCalculationFreshnessDoesNotFollowReadinessOrRoleCapability() {
        fun meta(value: String) = attendanceJson.decodeFromString<AttendanceCalculationMetadata>(value)
        assertNull(meta("""{"id":"saved","status":"ready","canCreateDrafts":false}""").sourceCurrent)
        assertEquals(false, meta("""{"id":"saved","status":"ready","sourceCurrent":false,"canCreateDrafts":false}""").sourceCurrent)
        assertEquals(true, meta("""{"id":"saved","status":"ready","sourceCurrent":true,"canCreateDrafts":false}""").sourceCurrent)
    }
}
