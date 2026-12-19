package com.workpasshub.android

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.workpasshub.android.data.attendance.AttendanceCrypto
import com.workpasshub.android.data.payroll.*
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

@RunWith(AndroidJUnit4::class)
class AdjustmentJournalTest {
    private val identity = PayrollSessionIdentity("https://payroll-qa.invalid/", "qa-user", "qa-company", "qa-member", "qa-person", "employee", listOf("self.read"))
    private fun request() = PendingAdjustmentAcknowledgement(identity, "qa-private-payroll", "qa-private-publication", 3, "qa-immutable-content", "qa-immutable-ack-key", 123)
    private fun directory() = File(InstrumentationRegistry.getInstrumentation().targetContext.cacheDir, "adjustment-journal-qa-${UUID.randomUUID()}").apply { mkdirs() }
    private fun cipher() = AttendanceCrypto("workpass.adjustment-journal.qa.v1")
    @Test fun keystoreReopenKeepsPublicationAndKeyWithoutPlaintextIdentifiers() {
        val dir = directory()
        try {
            EncryptedAdjustmentJournal(dir, cipher()).write(request())
            val bytes = dir.listFiles()!!.single().readBytes().toString(Charsets.ISO_8859_1)
            listOf("qa-private", "qa-immutable", "qa-user", "qa-person").forEach { assertFalse(bytes.contains(it)) }
            val reopened = EncryptedAdjustmentJournal(dir, cipher()); assertEquals(request(), reopened.read(identity))
            assertTrue(runCatching { reopened.write(request().copy(publicationVersion = 4)) }.isFailure)
            assertEquals(request(), reopened.read(identity)); reopened.clear(request()); assertNull(reopened.read(identity))
        } finally { dir.deleteRecursively() }
    }
    @Test fun allIdentityDimensionsIsolateRecoveryAndCiphertextCannotBeRelabelled() {
        val dir = directory()
        try {
            val journal = EncryptedAdjustmentJournal(dir, cipher()); journal.write(request())
            val others = listOf(identity.copy(server = "https://other.invalid/"), identity.copy(userId = "other"), identity.copy(companyId = "other"), identity.copy(personId = "rebound"), identity.copy(membershipId = "other"), identity.copy(role = "finance"), identity.copy(permissions = emptyList()))
            others.forEach { assertNull(journal.read(it)) }
            val other = others[3]; File(dir, identity.scope + ".bin").copyTo(File(dir, other.scope + ".bin"))
            assertTrue(runCatching { journal.read(other) }.isFailure); assertEquals(request(), journal.read(identity))
        } finally { dir.deleteRecursively() }
    }
    @Test fun damagedCiphertextCannotBecomeASecondAcknowledgement() {
        val dir = directory()
        try {
            val journal = EncryptedAdjustmentJournal(dir, cipher()); journal.write(request())
            val file = File(dir, identity.scope + ".bin"); val bytes = file.readBytes(); bytes[bytes.lastIndex] = (bytes.last().toInt() xor 1).toByte(); file.writeBytes(bytes)
            assertTrue(runCatching { journal.read(identity) }.isFailure); assertTrue(runCatching { journal.write(request().copy(requestKey = "new-key-never")) }.isFailure)
            assertArrayEquals(bytes, file.readBytes())
        } finally { dir.deleteRecursively() }
    }
    @Test fun competingControllerInstancesCannotOverwriteOrClearUnknownAcknowledgement() {
        val pool = Executors.newFixedThreadPool(2)
        try { repeat(12) {
            val dir = directory()
            try {
                val a = EncryptedAdjustmentJournal(dir, cipher()); val b = EncryptedAdjustmentJournal(dir, cipher())
                val first = request(); val second = first.copy(requestKey = "qa-second-key"); val gate = CountDownLatch(1)
                val futures = listOf(a to first, b to second).map { (store, value) -> pool.submit<Boolean> { gate.await(); runCatching { store.write(value) }.isSuccess } }
                gate.countDown(); val wins = futures.map { it.get(10, TimeUnit.SECONDS) }; assertEquals(1, wins.count { it })
                val winner = if(wins[0]) first else second; val loser = if(wins[0]) second else first
                assertEquals(winner, a.read(identity)); assertEquals(winner, b.read(identity)); assertTrue(runCatching { b.clear(loser) }.isFailure)
                assertEquals(winner, a.read(identity)); a.clear(winner); assertNull(b.read(identity))
            } finally { dir.deleteRecursively() }
        } } finally { pool.shutdownNow() }
    }
}
