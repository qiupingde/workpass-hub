package com.workpasshub.android.data.attendance

import com.workpasshub.android.data.PrivatePreferences
import com.workpasshub.android.sync.AttendanceIdentity
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.time.ZoneId

@Serializable data class CachedAttendanceSite(val id: String, val name: String)
@Serializable data class OfflineAttendanceContext(
    val identity: AttendanceIdentity, val companyName: String, val personName: String,
    val timezone: String, val verifiedAt: Long, val sites: List<CachedAttendanceSite>,
    val manualActions: List<String>, val configuration: AttendanceConfiguration? = null,
    val siteDetails: List<AttendanceSite> = emptyList(),
)

/** Minimal last verified context; this cache never grants server permission or contains colleagues. */
class OfflineIdentityCache(private val preferences: PrivatePreferences) {
    private val key = "attendance.active-context.v1"
    private val json = Json { ignoreUnknownKeys = true }
    fun save(context: OfflineAttendanceContext) {
        require(context.verifiedAt > 0); ZoneId.of(context.timezone)
        preferences.putDurable(key, json.encodeToString(context))
    }
    fun read(server: String): OfflineAttendanceContext? = runCatching {
        preferences.get(key)?.let { json.decodeFromString<OfflineAttendanceContext>(it) }
            ?.takeIf { it.identity.server == server && it.verifiedAt > 0 && runCatching { ZoneId.of(it.timezone) }.isSuccess }
    }.getOrNull()
    fun clear() = preferences.putDurable(key, null)
}
