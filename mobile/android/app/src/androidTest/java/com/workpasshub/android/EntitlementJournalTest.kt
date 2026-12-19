package com.workpasshub.android

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.workpasshub.android.data.attendance.AttendanceCrypto
import com.workpasshub.android.data.entitlement.*
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

@RunWith(AndroidJUnit4::class)
class EntitlementJournalTest {
    private val identity = EntitlementIdentity("https://entitlement-qa.invalid/", "qa-user", "qa-company", "qa-member", "qa-person", "employee", listOf("self.read"))
    private fun request() = PendingEntitlementRequest(identity, "api/hr/mobile/leave", "submit", buildJsonObject {
        put("reason", "private synthetic leave reason"); put("fundingFingerprint", "qa-immutable-funding"); put("idempotencyKey", "qa-entitlement-key")
    }, 123)
    private fun directory() = File(InstrumentationRegistry.getInstrumentation().targetContext.cacheDir, "entitlement-journal-qa-${UUID.randomUUID()}").apply { mkdirs() }
    private fun cipher() = AttendanceCrypto("workpass.entitlement-journal.qa.v1")

    @Test fun keystoreReopenRetainsExactPayloadWithoutPlaintextReasonOrFingerprint() {
        val dir = directory()
        try {
            EncryptedEntitlementJournal(dir, cipher()).write(request())
            val bytes = dir.listFiles()!!.single().readBytes().toString(Charsets.ISO_8859_1)
            listOf("private synthetic", "qa-immutable-funding", "qa-entitlement-key", identity.userId).forEach { assertFalse(bytes.contains(it)) }
            val reopened = EncryptedEntitlementJournal(dir, cipher()); assertEquals(request(), reopened.read(identity))
            assertTrue(runCatching { reopened.write(request().copy(data = JsonObject(request().data + ("fundingFingerprint" to JsonPrimitive("changed"))))) }.isFailure)
            assertEquals(request(), reopened.read(identity)); reopened.clear(request()); assertNull(reopened.read(identity))
        } finally { dir.deleteRecursively() }
    }
    @Test fun changedIdentityCannotReadOrMoveCiphertextToAnotherScope() {
        val dir = directory()
        try {
            val journal = EncryptedEntitlementJournal(dir, cipher()); journal.write(request())
            val variants = listOf(identity.copy(server = "https://other.invalid/"), identity.copy(userId = "other"), identity.copy(companyId = "other"), identity.copy(personId = "rebound"), identity.copy(membershipId = "replacement"))
            variants.forEach { assertNull(journal.read(it)) }
            // Role or permission edits keep the same subject's unknown request so it cannot be silently replaced.
            listOf(identity.copy(role = "hr"), identity.copy(permissions = emptyList())).forEach { assertEquals(request(), journal.read(it)); assertTrue(runCatching { journal.write(request().copy(identity = it, data = JsonObject(request().data + ("idempotencyKey" to JsonPrimitive("qa-new-key"))))) }.isFailure) }
            val other = variants[3]; File(dir, identity.journalScope + ".bin").copyTo(File(dir, other.journalScope + ".bin"))
            assertTrue(runCatching { journal.read(other) }.isFailure); assertEquals(request(), journal.read(identity))
        } finally { dir.deleteRecursively() }
    }
    @Test fun damagedJournalCannotSilentlyBecomeANewLeaveRequest() {
        val dir = directory()
        try {
            val journal = EncryptedEntitlementJournal(dir, cipher()); journal.write(request())
            val file = File(dir, identity.journalScope + ".bin"); val bytes = file.readBytes(); bytes[bytes.lastIndex] = (bytes.last().toInt() xor 1).toByte(); file.writeBytes(bytes)
            assertTrue(runCatching { journal.read(identity) }.isFailure); assertTrue(runCatching { journal.write(request()) }.isFailure); assertArrayEquals(bytes, file.readBytes())
        } finally { dir.deleteRecursively() }
    }
    @Test fun twoViewModelsCannotReplaceEachOthersUnknownFundingRequest() {
        val pool = Executors.newFixedThreadPool(2)
        try { repeat(12) {
            val dir = directory()
            try {
                val a = EncryptedEntitlementJournal(dir, cipher()); val b = EncryptedEntitlementJournal(dir, cipher())
                val first = request(); val second = first.copy(data = JsonObject(first.data + ("idempotencyKey" to JsonPrimitive("qa-second-key"))))
                val gate = CountDownLatch(1)
                val futures = listOf(a to first, b to second).map { (store, value) -> pool.submit<Boolean> { gate.await(); runCatching { store.write(value) }.isSuccess } }
                gate.countDown(); val wins = futures.map { it.get(10, TimeUnit.SECONDS) }; assertEquals(1, wins.count { it })
                val winner = if (wins[0]) first else second; val loser = if (wins[0]) second else first
                assertEquals(winner, a.read(identity)); assertEquals(winner, b.read(identity))
                assertTrue(runCatching { b.clear(loser) }.isFailure); assertEquals(winner, a.read(identity)); a.clear(winner); assertNull(b.read(identity))
            } finally { dir.deleteRecursively() }
        } } finally { pool.shutdownNow() }
    }
}
