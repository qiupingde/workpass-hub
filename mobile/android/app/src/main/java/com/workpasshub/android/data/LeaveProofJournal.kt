package com.workpasshub.android.data

import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import com.workpasshub.android.BuildConfig
import java.security.MessageDigest
import java.util.UUID

/** Durable idempotency only: never stores a file, filename, URI, or medical fields. */
internal class LeaveProofJournal(private val store: PrivatePreferences) {
    companion object {
        private val lock = Any()
        private fun hash(s: String): String = MessageDigest.getInstance("SHA-256")
            .digest(s.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }
        fun scope(server: String, user: String, company: String, request: String): String {
            require(listOf(server, user, company, request).all { it.isNotBlank() })
            val canonicalServer = ServerAddress.parse(server, BuildConfig.DEBUG).toString()
            return hash(Json.encodeToString(listOf(canonicalServer, user, company, request)))
        }
        fun fingerprint(filename: String, mime: String, contentHash: String, medical: LeaveMedicalMetadata): String =
            hash(Json.encodeToString(listOf(filename, mime, contentHash, medical.certificateDate.orEmpty(), medical.certificateDays?.toString().orEmpty(), medical.clinic.orEmpty())))
    }
    private fun key(scope: String): String { require(scope.matches(Regex("[a-f0-9]{64}"))); return "leave-proof-v1:$scope" }
    private fun readLocked(scope: String): Pair<String, String>? {
        val raw = store.getStrict(key(scope)) ?: return null
        val parts = raw.split(':')
        require(parts.size == 2 && parts[0].matches(Regex("[a-f0-9]{64}")) && runCatching { UUID.fromString(parts[1]).toString() == parts[1] }.getOrDefault(false)) { "leave_proof_recovery_unavailable" }
        return parts[0] to parts[1]
    }
    fun read(scope: String): Pair<String, String>? = synchronized(lock) { readLocked(scope) }
    fun write(scope: String, pending: Pair<String, String>) = synchronized(lock) {
        val existing = readLocked(scope)
        check(existing == null || existing == pending) { "leave_proof_unknown_outcome" }
        require(pending.first.matches(Regex("[a-f0-9]{64}")) && runCatching { UUID.fromString(pending.second).toString() == pending.second }.getOrDefault(false))
        store.putDurable(key(scope), "${pending.first}:${pending.second}")
    }
    fun clear(scope: String, expected: Pair<String, String>) = synchronized(lock) {
        check(readLocked(scope) == expected) { "leave_proof_request_changed" }
        store.putDurable(key(scope), null)
    }
}
