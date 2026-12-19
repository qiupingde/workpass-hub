package com.workpasshub.android.location

import kotlinx.serialization.Serializable

@Serializable data class DeviceLocationFix(
    val latitude: Double, val longitude: Double, val accuracyMeters: Double?,
    val locationTime: Long, val fixElapsedMillis: Long, val mock: Boolean, val provider: String,
)
@Serializable data class LocationEvidence(
    val status: String, val permission: String, val collectedAt: Long, val eventElapsedMillis: Long,
    val ageAtCaptureMs: Long?, val fix: DeviceLocationFix? = null,
)

/** Age is fixed when the event is captured. Upload delay and later boot clocks never modify it. */
fun locationAgeAtCapture(fixElapsedMillis: Long, eventElapsedMillis: Long): Long? =
    if (fixElapsedMillis < 0 || eventElapsedMillis < fixElapsedMillis) null else eventElapsedMillis - fixElapsedMillis

fun validLocationCoordinates(latitude: Double, longitude: Double, accuracyMeters: Double?): Boolean =
    latitude.isFinite() && longitude.isFinite() && latitude in -90.0..90.0 && longitude in -180.0..180.0 &&
        (accuracyMeters == null || accuracyMeters.isFinite() && accuracyMeters >= 0)

interface LocationReader { suspend fun capture(): LocationEvidence }
