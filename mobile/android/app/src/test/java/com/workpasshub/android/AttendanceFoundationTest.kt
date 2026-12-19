package com.workpasshub.android

import com.workpasshub.android.data.*
import com.workpasshub.android.data.attendance.*
import com.workpasshub.android.location.*
import com.workpasshub.android.sync.*
import kotlinx.coroutines.*
import kotlinx.serialization.json.*
import okhttp3.CookieJar
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.SocketPolicy
import org.junit.Assert.*
import org.junit.Test
import java.util.concurrent.TimeUnit

class AttendanceFoundationTest {
    @Test fun cachedFixUsesNewestEligibleProvider() {
        val fix = DeviceLocationFix(1.0, 103.0, 5.0, 0, 100_000, false, "network")
        val newer = fix.copy(fixElapsedMillis = 110_000, provider = "fused")
        val invalid = listOf(fix.copy(mock = true), fix.copy(latitude = 91.0),
            fix.copy(accuracyMeters = -1.0), fix.copy(fixElapsedMillis = 200_001))
        assertNull(freshestCachedFix(invalid, 200_000))
        assertEquals(newer, freshestCachedFix(listOf(newer, fix) + invalid, 200_000))
    }

    @Test fun cachedFixExpiresAfterTwoMinutes() {
        val fix = DeviceLocationFix(1.0, 103.0, null, 0, 10, false, "gps")
        assertEquals(fix, freshestCachedFix(listOf(fix), 120_010))
        assertNull(freshestCachedFix(listOf(fix), 120_011))
    }

    private val identity=AttendanceIdentity("https://company.example/","user-a","company-a","person-a")
    private fun envelope()=OutboxEnvelope(identity,"event-123456","session-123456",1000,buildJsonObject {put("action","clock_in");put("capturedAt",1000)})
    @Test fun everyIdentityBoundaryChangesTheScope() {
        val variants=listOf(identity,identity.copy(server="https://other.example/"),identity.copy(userId="user-b"),identity.copy(companyId="company-b"),identity.copy(personId="person-b"))
        assertEquals(5,variants.map {it.scopeKey}.distinct().size)
        assertFalse(identity.scopeKey.contains("person-a"))
    }
    @Test fun newIdentityCancelsAnInflightOldLease()=runBlocking {
        val coordinator=ActiveIdentityCoordinator();val lease=coordinator.activate(identity,true)
        val started=CompletableDeferred<Unit>();var completed=false
        val job=launch {coordinator.withLease(lease){started.complete(Unit);awaitCancellation()};completed=true}
        started.await();val next=coordinator.activate(identity.copy(userId="user-b"),true);job.join()
        assertTrue(job.isCancelled);assertFalse(completed);assertFalse(coordinator.isCurrent(lease));assertTrue(coordinator.isCurrent(next))
    }
    @Test fun samePersonAfterReloginDoesNotRevalidateAnOldLease()=runBlocking {
        val coordinator=ActiveIdentityCoordinator();val old=coordinator.activate(identity,true)
        coordinator.pause();val replacement=coordinator.activate(identity,true)
        assertNotEquals(old.epoch,replacement.epoch)
        var called=false
        val failure=runCatching {coordinator.withLease(old){called=true}}.exceptionOrNull()
        assertTrue(failure is CancellationException);assertFalse(called)
    }
    @Test fun offlineIdentityDoesNotClaimOnlineVerification() {
        val coordinator=ActiveIdentityCoordinator();val lease=coordinator.activate(identity,false)
        assertFalse(coordinator.state.value!!.verifiedOnline)
        coordinator.markVerified(lease);assertTrue(coordinator.state.value!!.verifiedOnline)
        coordinator.pause();coordinator.markVerified(lease);assertNull(coordinator.state.value)
    }
    @Test fun cacheOnlyRestoresTheMatchingServerAndLogoutRemovesIt() {
        val storage=object:PrivatePreferences {var data:String?=null;override fun get(name:String)=data;override fun putDurable(name:String,value:String?){data=value}}
        val cache=OfflineIdentityCache(storage)
        val context=OfflineAttendanceContext(identity,"Learning company","Learning person","Asia/Singapore",1000,listOf(CachedAttendanceSite("site","Learning site")),listOf("clock_in"))
        cache.save(context);assertEquals(context,cache.read(identity.server));assertNull(cache.read("https://other.example/"))
        assertFalse(storage.data!!.contains("password"));assertFalse(storage.data!!.contains("cookie"))
        cache.clear();assertNull(cache.read(identity.server))
    }
    @Test fun malformedCacheDoesNotCreateAnAuthenticatedContext() {
        val storage=object:PrivatePreferences {override fun get(name:String)="{not-json";override fun putDurable(name:String,value:String?) {}}
        assertNull(OfflineIdentityCache(storage).read(identity.server))
    }
    @Test fun ageUsesCaptureMonotonicClockNotUploadDelayOrWallClock() {
        assertEquals(2000L,locationAgeAtCapture(10_000,12_000))
        assertNull(locationAgeAtCapture(10_000,500))
        assertNull(locationAgeAtCapture(-1,500))
        val evidence=LocationEvidence("captured","precise",500,12_000,2000,DeviceLocationFix(1.3,103.8,12.0,500,10_000,true,"gps"))
        assertTrue(evidence.fix!!.mock);assertEquals(2000L,evidence.ageAtCaptureMs)
    }
    @Test fun coordinatesDoNotSubstituteZerosForMissingOrAcceptNan() {
        assertTrue(validLocationCoordinates(0.0,0.0,null)) // Real coordinates; missing data is a null fix.
        assertFalse(validLocationCoordinates(Double.NaN,103.0,1.0));assertFalse(validLocationCoordinates(1.0,181.0,1.0))
        assertFalse(validLocationCoordinates(1.0,103.0,-1.0));assertFalse(validLocationCoordinates(1.0,103.0,Double.POSITIVE_INFINITY))
    }
    @Test fun originalTimeAndIdentifiersRemainInTheImmutableEnvelope() {
        val row=envelope();validateOutboxEnvelope(row)
        assertEquals(1000L,row.capturedAt);assertEquals("event-123456",row.clientEventId)
        assertNotEquals(payloadHash(row.payload.toString().toByteArray()),payloadHash(buildJsonObject {put("capturedAt",2000)}.toString().toByteArray()))
    }
    @Test fun offlineOutboxRejectsBiometricAndCredentialPayloadsRecursively() {
        for(key in listOf("imageBase64","faceSessionId","cookie","password","embedding","matched")) {
            val value=envelope().copy(payload=buildJsonObject {put("nested",buildJsonArray {add(buildJsonObject {put(key,"never-persist")})})})
            assertEquals("attendance_offline_face_forbidden",runCatching {validateOutboxEnvelope(value)}.exceptionOrNull()?.message)
        }
    }
    @Test fun retryClassificationCannotTurnAuthorizationOrBusinessRejectionIntoRetrySuccess() {
        for(status in listOf(0,408,429,500,503))assertEquals(OutboxFailure.RETRY,classifyOutboxFailure(status))
        assertEquals(OutboxFailure.AUTH_REQUIRED,classifyOutboxFailure(401))
        for(status in listOf(400,403,404,409,422))assertEquals(OutboxFailure.BLOCKED,classifyOutboxFailure(status))
        assertEquals(OutboxFailure.BLOCKED,classifyOutboxFailure(200)) // Business receipt must be inspected independently.
    }
    @Test fun transportCancellationDoesNotWaitForTheSeventyFiveSecondTimeout()=runBlocking {
        MockWebServer().use {server->
            server.start(java.net.InetAddress.getByName("127.0.0.1"),0)
            server.enqueue(MockResponse().setSocketPolicy(SocketPolicy.NO_RESPONSE))
            val api=WorkPassApi("http://127.0.0.1:${server.port}/",CookieJar.NO_COOKIES)
            val task=launch {api.bootstrap()}
            assertNotNull(withContext(Dispatchers.IO){server.takeRequest(3,TimeUnit.SECONDS)})
            withTimeout(1500){task.cancelAndJoin()};assertTrue(task.isCancelled)
        }
    }
    @Test fun transportRetainsStatusStableReasonAndRetryHint()=runBlocking {
        MockWebServer().use {server->
            server.start(java.net.InetAddress.getByName("127.0.0.1"),0)
            server.enqueue(MockResponse().setResponseCode(429).setHeader("Retry-After","12").setBody("""{"code":-1,"reasonCode":"rate_limited","message":"Wait"}"""))
            val error=runCatching {WorkPassApi("http://127.0.0.1:${server.port}/",CookieJar.NO_COOKIES).bootstrap()}.exceptionOrNull() as ApiException
            assertEquals(429,error.status);assertEquals("rate_limited",error.reasonCode);assertEquals("12",error.retryAfter)
        }
    }
}
