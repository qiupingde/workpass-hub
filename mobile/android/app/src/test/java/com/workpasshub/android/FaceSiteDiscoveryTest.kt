package com.workpasshub.android

import com.workpasshub.android.data.*
import com.workpasshub.android.data.attendance.*
import com.workpasshub.android.sync.ActiveIdentityCoordinator
import com.workpasshub.android.sync.AttendanceIdentity
import com.workpasshub.android.ui.FaceSitePickerState
import com.workpasshub.android.ui.friendlyMessageResource
import kotlinx.coroutines.*
import kotlinx.serialization.json.*
import okhttp3.CookieJar
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.*
import org.junit.Test
import java.util.concurrent.TimeUnit

class FaceSiteDiscoveryTest {
    private val fence = AttendanceFence("fence", 2, 2, AttendanceFenceDefinition("site", "Boundary", 1.3, 103.8, 100.0, 25.0, 30, 5, "required"))
    private fun site(id: String, distance: Double? = 10.0, eligible: Boolean = true, flags: List<String> = emptyList(), geometry: String = "within", boundary: AttendanceFence? = fence) =
        FaceAttendanceSite(id, "Site $id", boundary, AttendanceLocationResult(distanceMeters = distance, geometry = geometry, flags = flags), eligible)
    private fun result(items: List<FaceAttendanceSite>, mode: String = "company_all", total: Int = items.size, page: Int = 1) =
        FaceSiteDiscovery("person", mode, 3, 1000, items, total, page, 50, items.firstOrNull { it.canRecommend }?.id, snapshot = "a".repeat(64))

    @Test fun explicitEmptyAuthorizationNeverSelectsAnAssignmentFallback() {
        val discovery = result(emptyList(), "selected").copy(reasonCodes = listOf("no_authorized_sites"))
        discovery.validate("person", 1)
        val state = FaceSitePickerState(discovery = discovery)
        assertNull(state.selected)
        assertFalse(state.canContinue)
        assertEquals("selected", discovery.mode)
    }

    @Test fun onlyAnEvaluatedCompliantSiteCanBeRecommended() {
        assertTrue(site("good").canRecommend)
        listOf(
            site("missing-fence", boundary = null),
            site("unknown-distance", distance = null),
            site("outside", geometry = "outside"),
            site("uncertain", geometry = "boundary_uncertain"),
            site("stale", flags = listOf("location_stale")),
            site("poor", flags = listOf("location_low_accuracy")),
            site("mock", flags = listOf("location_mock_reported")),
            site("denied", eligible = false, flags = listOf("location_denied")),
        ).forEach { assertFalse(it.id, it.canRecommend) }
    }

    @Test fun overlappingEligiblePointsRemainIndividuallySelectableAndSortByDistance() {
        val near = site("near", 8.0); val overlap = site("overlap", 10.0)
        val outside = site("outside", 500.0, eligible = false, geometry = "outside")
        val unknown = site("unknown", null, eligible = false, geometry = "unknown", boundary = null)
        val values = nearestFaceSites(listOf(unknown, outside, overlap, near))
        assertEquals(listOf("near", "overlap", "outside", "unknown"), values.map { it.id })
        val state = FaceSitePickerState(discovery = result(values), selectedId = "overlap")
        assertTrue(state.canContinue)
        assertEquals("overlap", state.selected?.id)
        assertFalse(state.copy(selectedId = "forged").canContinue)
        assertFalse(state.copy(selectedId = "outside").canContinue)
    }

    @Test fun advisoryWarningRequiresExplicitSelectionAndNeverBecomesARecommendation() {
        val advisory = site("advisory", 500.0, eligible = false, flags = listOf("location_outside"), geometry = "outside",
            boundary = fence.copy(definition = fence.definition.copy(mode = "advisory")))
            .copy(location = AttendanceLocationResult(distanceMeters = 500.0, geometry = "outside", flags = listOf("location_outside"), disposition = "warning"))
        val discovery = result(listOf(advisory))
        discovery.validate("person", 1)
        assertNull(discovery.recommendedSiteId)
        assertFalse(advisory.canRecommend)
        assertTrue(advisory.canSelect)
        val state = FaceSitePickerState(discovery = discovery)
        assertFalse(state.canContinue)
        assertTrue(state.copy(selectedId = advisory.id).canContinue)
        assertFalse(advisory.copy(fence = null).canSelect)
        assertFalse(advisory.copy(fence = fence).canSelect)
        assertFalse(advisory.copy(location = advisory.location.copy(disposition = "manual_review_required")).canSelect)
    }

    @Test fun unfencedSitesRequireExplicitServerCapabilityAndNeverAutoRecommend() {
        val unfenced = site("unfenced", distance = null, eligible = false, flags = listOf("fence_not_configured"), geometry = "unknown", boundary = null).let { it.copy(location = it.location.copy(disposition = "warning")) }
        val old = result(listOf(unfenced))
        assertFalse(old.canSelect(unfenced))
        val modern = old.copy(unfencedFaceReview = true)
        assertTrue(modern.canSelect(unfenced))
        assertFalse(unfenced.canRecommend)
        assertFalse(modern.canSelect(unfenced.copy(location = unfenced.location.copy(flags = emptyList()))))
        assertFalse(modern.canSelect(unfenced.copy(location = unfenced.location.copy(disposition = "manual_review_required"))))
        assertFalse(FaceSitePickerState(discovery = modern).canContinue)
        assertTrue(FaceSitePickerState(discovery = modern, selectedId = unfenced.id).canContinue)
    }

    @Test fun unusableAdvisoryFenceRequiresReviewCapabilityEvenWhenFenceRecordExists() {
        val advisory = fence.copy(definition = fence.definition.copy(mode = "advisory"))
        val invalid = site("invalid", distance = null, eligible = false, flags = listOf("fence_not_configured"), geometry = "unknown", boundary = advisory)
            .let { it.copy(location = it.location.copy(disposition = "warning")) }
        val old = result(listOf(invalid))
        assertFalse(invalid.canSelect)
        assertFalse(old.canSelect(invalid))
        assertTrue(old.copy(unfencedFaceReview = true).canSelect(invalid))
        assertFalse(old.copy(unfencedFaceReview = true).canSelect(invalid.copy(location = invalid.location.copy(disposition = "manual_review_required"))))
        assertFalse(invalid.canRecommend)
    }

    @Test fun responsesForAnotherPersonOrContradictoryEligibilityAreRejected() {
        assertThrows(IllegalArgumentException::class.java) { result(listOf(site("one"))).validate("another-person", 1) }
        assertThrows(IllegalArgumentException::class.java) { result(listOf(site("one", boundary = null))).validate("person", 1) }
        assertThrows(IllegalArgumentException::class.java) { result(listOf(site("one", distance = Double.NaN))).validate("person", 1) }
    }

    @Test fun changedAuthorizationOrPaginationCannotBeMergedIntoOldSelections() {
        val first = result(listOf(site("one")), total = 2)
        val second = result(listOf(site("two")), total = 2, page = 2).copy(recommendedSiteId = first.recommendedSiteId)
        assertEquals(listOf("one", "two"), mergeFaceSitePages(first, second).items.map { it.id })
        assertThrows(IllegalArgumentException::class.java) { mergeFaceSitePages(first, second.copy(version = 4)) }
        assertThrows(IllegalArgumentException::class.java) { mergeFaceSitePages(first, second.copy(unfencedFaceReview = true)) }
        assertThrows(IllegalArgumentException::class.java) { mergeFaceSitePages(first, second.copy(personId = "other")) }
        assertThrows(IllegalArgumentException::class.java) { mergeFaceSitePages(first, second.copy(items = first.items)) }
        assertThrows(IllegalArgumentException::class.java) { mergeFaceSitePages(first, second.copy(total = 1)) }
        assertThrows(IllegalArgumentException::class.java) { mergeFaceSitePages(first, second.copy(snapshot = "b".repeat(64))) }
        assertThrows(IllegalArgumentException::class.java) { mergeFaceSitePages(first.copy(snapshot = null), second.copy(snapshot = null)) }
        assertThrows(IllegalArgumentException::class.java) { second.copy(snapshot = "bad").validate("person", 2) }
    }

    @Test fun changedGlobalRecommendationCannotKeepAnEarlierPageSelected() {
        val first = result(listOf(site("one")), total = 2)
        val second = result(listOf(site("two")), total = 2, page = 2).copy(recommendedSiteId = "one")
        listOf(null to "one", "one" to null, "one" to "two").forEach { (before, after) ->
            assertThrows(IllegalArgumentException::class.java) {
                mergeFaceSitePages(first.copy(recommendedSiteId = before), second.copy(recommendedSiteId = after))
            }
        }
    }

    @Test fun changedGlobalLocationReasonsRequireFreshDiscovery() {
        val first = result(listOf(site("one", eligible = false, flags = listOf("location_stale"))), total = 2)
            .copy(reasonCodes = listOf("no_compliant_sites", "location_stale"))
        val second = result(listOf(site("two", eligible = false, flags = listOf("location_stale", "location_low_accuracy"))), total = 2, page = 2)
            .copy(reasonCodes = listOf("no_compliant_sites", "location_stale", "location_low_accuracy"))
        assertThrows(IllegalArgumentException::class.java) { mergeFaceSitePages(first, second) }
        assertThrows(IllegalArgumentException::class.java) { mergeFaceSitePages(first.copy(reasonCodes = second.reasonCodes), second.copy(reasonCodes = first.reasonCodes)) }
    }

    @Test fun stableGlobalSnapshotAllowsLaterServerTimeAndReorderedReasons() {
        val first = result(listOf(site("one", eligible = false, flags = listOf("location_stale"))), total = 2)
            .copy(reasonCodes = listOf("no_compliant_sites", "location_stale"))
        val second = result(listOf(site("two", eligible = false, flags = listOf("location_stale"))), total = 2, page = 2)
            .copy(serverNow = 2000, reasonCodes = listOf("location_stale", "no_compliant_sites"))
        val merged = mergeFaceSitePages(first, second)
        assertEquals(listOf("one", "two"), merged.items.map { it.id })
        assertNull(merged.recommendedSiteId)
        assertEquals(2000L, merged.serverNow)
    }

    @Test fun lateFaceSessionResponseCannotRenderAfterPersonOrEpochChanges() = runBlocking {
        val identity = AttendanceIdentity("https://example.test", "user", "company", "person")
        listOf(identity.copy(personId = "replacement"), identity).forEach { nextIdentity ->
            val coordinator = ActiveIdentityCoordinator()
            val lease = coordinator.activate(identity, true)
            val started = CompletableDeferred<Unit>()
            val lateResponse = CompletableDeferred<String>()
            var responseArrived = false
            var renderedSession: String? = null
            val request = launch {
                val session = coordinator.withLease(lease) {
                    started.complete(Unit)
                    // Simulate a transport completing even after its caller was cancelled.
                    withContext(NonCancellable) { lateResponse.await().also { responseArrived = true } }
                }
                renderedSession = session
            }
            started.await()
            coordinator.activate(nextIdentity, true)
            lateResponse.complete("session")
            request.join()
            assertTrue(responseArrived)
            assertNull(renderedSession)
        }
    }

    @Test fun unchangedIdentityLeaseAllowsTheSessionResponse() = runBlocking {
        val coordinator = ActiveIdentityCoordinator()
        val lease = coordinator.activate(AttendanceIdentity("https://example.test", "user", "company", "person"), true)
        assertEquals("session", coordinator.withLease(lease) { "session" })
    }

    @Test fun originalClockOutSiteCanCloseWithoutSelectingANewAuthorizedSite() {
        val state = FaceSitePickerState(fixedClockOutSite = AttendanceSite("original", "Original site"), selectedId = "original")
        assertTrue(state.canContinue)
        assertNull(state.discovery)
        assertFalse(state.copy(loading = true).canContinue)
    }

    @Test fun discoverySendsOnlyCompanyAndLocationNotClientChosenEmployee() = runBlocking {
        MockWebServer().use { server ->
            server.start(java.net.InetAddress.getByName("127.0.0.1"), 0)
            val api = WorkPassApi("http://127.0.0.1:${server.port}/", CookieJar.NO_COOKIES)
            server.enqueue(MockResponse().setBody("""{"code":0,"data":{"personId":"person","mode":"selected","version":2,"serverNow":1000,"items":[],"total":0,"page":1,"pageSize":50,"recommendedSiteId":null,"reasonCodes":["no_authorized_sites"],"snapshot":"${"a".repeat(64)}"}}"""))
            val response = api.discoverFaceSites("company", "person", AttendanceLocation("denied"))
            assertEquals("selected", response.mode)
            assertEquals("a".repeat(64), response.snapshot)
            val request = server.takeRequest(1, TimeUnit.SECONDS)!!
            assertEquals("/api/hr/attendance", request.path)
            val wire = attendanceJson.parseToJsonElement(request.body.readUtf8()).jsonObject
            assertEquals("sites.discover", wire.getValue("action").jsonPrimitive.content)
            assertEquals("company", wire.getValue("companyId").jsonPrimitive.content)
            val data = wire.getValue("data").jsonObject
            assertEquals(setOf("location", "page", "pageSize"), data.keys)
            assertEquals("denied", data.getValue("location").jsonObject.getValue("status").jsonPrimitive.content)
            assertFalse(data.containsKey("personId"))
        }
    }

    @Test fun faceSessionAndVerifyBothCarryAttendanceEvidenceWhileEnrollDoesNot() = runBlocking {
        MockWebServer().use { server ->
            server.start(java.net.InetAddress.getByName("127.0.0.1"), 0)
            val api = WorkPassApi("http://127.0.0.1:${server.port}/", CookieJar.NO_COOKIES)
            val evidence = buildJsonObject { put("expectedPersonId", "person"); put("location", buildJsonObject { put("status", "denied") }) }
            server.enqueue(MockResponse().setBody("""{"code":0,"data":{"sessionId":"session","expiresAt":3000,"purpose":"clock_in"}}"""))
            val session = api.faceSession("company", "clock_in", "site", evidence)
            val sessionWire = attendanceJson.parseToJsonElement(server.takeRequest(1, TimeUnit.SECONDS)!!.body.readUtf8()).jsonObject
            assertEquals(evidence, sessionWire["attendanceEvidence"])
            assertEquals("site", sessionWire.getValue("siteId").jsonPrimitive.content)
            server.enqueue(MockResponse().setBody("""{"code":0,"data":{"accepted":false,"matched":false}}"""))
            api.submitFace("company", session, "synthetic-image", false, evidence)
            val verifyWire = attendanceJson.parseToJsonElement(server.takeRequest(1, TimeUnit.SECONDS)!!.body.readUtf8()).jsonObject
            assertEquals(evidence, verifyWire["attendanceEvidence"])
            server.enqueue(MockResponse().setBody("""{"code":0,"data":{"sessionId":"enroll","expiresAt":3000,"purpose":"enroll"}}"""))
            api.faceSession("company", "enroll", null, evidence)
            val enrollWire = attendanceJson.parseToJsonElement(server.takeRequest(1, TimeUnit.SECONDS)!!.body.readUtf8()).jsonObject
            assertFalse(enrollWire.containsKey("attendanceEvidence"))
        }
    }
    @Test fun faceSiteFlowErrorCodesAreLocalizedInsteadOfShownRaw() {
        assertEquals(R.string.attendance_sites_changed, friendlyMessageResource("attendance_sites_changed"))
        assertEquals(R.string.inline_clock_session_changed_refresh_and_contact_7720bf6f, friendlyMessageResource("clock_changed"))
        assertEquals(R.string.inline_employee_binding_or_authorization_changed_d8afbc1f, friendlyMessageResource("identity_changed"))
    }

    @Test fun mapPickedSitePointIsDecodedForReadOnlyDisplay() {
        val decoded = attendanceJson.decodeFromString<FaceAttendanceSite>(
            """{"id":"s","name":"Jurong Site","fence":null,"address":"1 Synthetic Road","latitude":1.3345,"longitude":103.742,"location":{"geometry":"unknown","flags":["fence_not_configured"],"disposition":"warning"},"eligible":false}"""
        )
        assertEquals("1 Synthetic Road", decoded.address)
        assertEquals(1.3345 to 103.742, decoded.mapPoint)
        assertEquals("geo:1.3345,103.742?q=1.3345,103.742(Jurong%20Site)", siteMapUri(decoded.name, decoded.mapPoint!!))
        // Without a site point the published fence centre is shown; older servers omit the fields.
        assertEquals(1.3 to 103.8, site("legacy").mapPoint)
        assertEquals("", site("legacy").address)
        assertNull(site("none", boundary = null).mapPoint)
        assertNull(site("none", boundary = null).copy(latitude = 1.3).mapPoint)
        assertNull(site("none", boundary = null).copy(latitude = Double.NaN, longitude = 103.8).mapPoint)
    }
}
