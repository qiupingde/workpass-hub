package com.workpasshub.android.data.attendance

import com.workpasshub.android.data.WorkPassApi
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.*

/** A foreground, server-evaluated view. This is never an offline authorization grant. */
@Serializable data class FaceAttendanceSite(
    val id: String, val name: String, val fence: AttendanceFence? = null,
    val location: AttendanceLocationResult, val eligible: Boolean,
    /** Read-only copy of the point and address HR picked for the site on the web map. */
    val address: String = "", val latitude: Double? = null, val longitude: Double? = null,
) {
    /** The site's stored point, else the published fence centre; null when neither is set. */
    val mapPoint: Pair<Double, Double>? get() = sitePoint(latitude, longitude)
        ?: fence?.definition?.let { sitePoint(it.latitude, it.longitude) }

    val canRecommend: Boolean get() = eligible && fence != null && location.geometry == "within" &&
        location.flags.isEmpty() && location.distanceMeters?.let { it.isFinite() && it >= 0 } == true
    // Advisory warnings may be explicitly accepted, but never become an automatic recommendation.
    val canSelect: Boolean get() = canRecommend || (fence?.definition?.mode == "advisory" &&
        "fence_not_configured" !in location.flags &&
        location.disposition == "warning" && location.flags.isNotEmpty())
}

@Serializable data class FaceSiteDiscovery(
    val personId: String, val mode: String, val version: Int, val serverNow: Long,
    val items: List<FaceAttendanceSite>, val total: Int, val page: Int, val pageSize: Int,
    val recommendedSiteId: String? = null, val reasonCodes: List<String> = emptyList(),
    val snapshot: String? = null,
    val unfencedFaceReview: Boolean = false,
) {
    fun canSelect(site: FaceAttendanceSite): Boolean = site.canSelect || (unfencedFaceReview && !site.eligible && site.location.flags.contains("fence_not_configured") && site.location.disposition == "warning")

    fun validate(expectedPerson: String, requestedPage: Int) {
        require(personId == expectedPerson && mode in setOf("company_all", "selected") && version >= 0) { "identity_changed" }
        require(page == requestedPage && pageSize in 1..50 && total >= items.size && items.size <= pageSize) { "invalid_response" }
        require(items.all { it.id.isNotBlank() && it.name.isNotBlank() } && items.map { it.id }.distinct().size == items.size) { "invalid_response" }
        require(items.all { it.location.distanceMeters?.let { distance -> distance.isFinite() && distance >= 0 } != false }) { "invalid_response" }
        require(snapshot == null || snapshot.matches(Regex("[a-f0-9]{64}"))) { "invalid_response" }
        // A contradictory eligibility flag must not turn a missing fence or warning into permission.
        require(items.none { it.eligible && !it.canRecommend }) { "invalid_response" }
    }
}

fun nearestFaceSites(items: List<FaceAttendanceSite>): List<FaceAttendanceSite> =
    items.sortedWith(compareBy<FaceAttendanceSite> { it.location.distanceMeters ?: Double.POSITIVE_INFINITY }.thenBy { it.id })

fun mergeFaceSitePages(previous: FaceSiteDiscovery?, next: FaceSiteDiscovery): FaceSiteDiscovery {
    if (next.page == 1) return next.copy(items = nearestFaceSites(next.items))
    require(previous != null && next.personId == previous.personId && next.mode == previous.mode &&
        next.version == previous.version && next.page == previous.page + 1 && next.pageSize == previous.pageSize &&
        next.total == previous.total && next.unfencedFaceReview == previous.unfencedFaceReview) { "attendance_sites_changed" }
    // Old services can still show their first page, but cannot prove later pages share a snapshot.
    require(previous.snapshot != null && next.snapshot == previous.snapshot) { "attendance_sites_changed" }
    // Both fields describe the entire authorized collection, before the server slices each page.
    // A changed evaluation must restart discovery instead of preserving an older recommendation.
    require(next.recommendedSiteId == previous.recommendedSiteId &&
        next.reasonCodes.toSet() == previous.reasonCodes.toSet()) { "attendance_sites_changed" }
    require(previous.items.none { old -> next.items.any { it.id == old.id } }) { "attendance_sites_changed" }
    return next.copy(items = nearestFaceSites(previous.items + next.items))
}

suspend fun WorkPassApi.discoverFaceSites(company: String, person: String, location: AttendanceLocation, page: Int = 1): FaceSiteDiscovery {
    require(page > 0)
    val result = attendanceJson.decodeFromJsonElement<FaceSiteDiscovery>(attendanceCommand(company, "sites.discover", buildJsonObject {
        put("location", attendanceJson.encodeToJsonElement(location)); put("page", page); put("pageSize", 50)
    }))
    result.validate(person, page)
    return result
}

/** Accepts only finite WGS84 pairs; the server additionally restricts them to Singapore. */
internal fun sitePoint(latitude: Double?, longitude: Double?): Pair<Double, Double>? =
    if (latitude != null && longitude != null && latitude.isFinite() && longitude.isFinite() &&
        latitude in -90.0..90.0 && longitude in -180.0..180.0) latitude to longitude else null

/** A geo: link that any installed maps app can open read-only; never sent to the server. */
fun siteMapUri(name: String, point: Pair<Double, Double>): String {
    val (lat, lng) = point
    val label = java.net.URLEncoder.encode(name, "UTF-8").replace("+", "%20")
    return "geo:$lat,$lng?q=$lat,$lng($label)"
}
