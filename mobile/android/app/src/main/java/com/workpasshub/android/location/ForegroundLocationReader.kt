package com.workpasshub.android.location

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationManager
import android.os.Build
import android.os.CancellationSignal
import android.os.SystemClock
import androidx.core.content.ContextCompat
import androidx.core.location.LocationCompat
import androidx.core.location.LocationManagerCompat
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.coroutines.resume

internal fun freshestCachedFix(fixes: List<DeviceLocationFix>, elapsed: Long): DeviceLocationFix? =
    fixes.filter { fix ->
        !fix.mock && validLocationCoordinates(fix.latitude, fix.longitude, fix.accuracyMeters) &&
            locationAgeAtCapture(fix.fixElapsedMillis, elapsed)?.let { it <= 120_000L } == true
    }.maxByOrNull { it.fixElapsedMillis }

private fun Location.toFix() = DeviceLocationFix(
    latitude, longitude, if (hasAccuracy()) accuracy.toDouble() else null,
    time, elapsedRealtimeNanos / 1_000_000, LocationCompat.isMock(this), provider.orEmpty()
)

/** Called only after a user action on the foreground capture screen; workers never access this reader. */
class ForegroundLocationReader(private val context: Context, private val timeoutMillis: Long = 12_000) : LocationReader {
    private val manager = context.getSystemService(LocationManager::class.java)
    private fun granted(permission: String) = ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED
    override suspend fun capture(): LocationEvidence {
        val fine = granted(Manifest.permission.ACCESS_FINE_LOCATION)
        val coarse = granted(Manifest.permission.ACCESS_COARSE_LOCATION)
        val permission = when { fine -> "precise"; coarse -> "approximate"; else -> "denied" }
        fun result(status: String, fix: DeviceLocationFix? = null, elapsed: Long = SystemClock.elapsedRealtime()): LocationEvidence {
            val now = System.currentTimeMillis()
            val age = fix?.let { locationAgeAtCapture(it.fixElapsedMillis, elapsed) }
            val statusChecked = if(fix != null && (!validLocationCoordinates(fix.latitude,fix.longitude,fix.accuracyMeters)||age==null)) "invalid" else status
            return LocationEvidence(statusChecked,permission,now,elapsed,age,fix)
        }
        if (!fine && !coarse) return result("denied")
        if (manager == null || !LocationManagerCompat.isLocationEnabled(manager)) return result("disabled")
        return try {
            val providers = buildList {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && manager.isProviderEnabled(LocationManager.FUSED_PROVIDER))
                    add(LocationManager.FUSED_PROVIDER)
                if (manager.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) add(LocationManager.NETWORK_PROVIDER)
                if (fine && manager.isProviderEnabled(LocationManager.GPS_PROVIDER)) add(LocationManager.GPS_PROVIDER)
            }
            if (providers.isEmpty()) return result("unavailable")
            for (provider in providers) {
                val value = withTimeoutOrNull((timeoutMillis / providers.size).coerceAtLeast(1)) { current(provider) }
                if (value != null) return result("captured", value.toFix())
            }
            @SuppressLint("MissingPermission")
            val cached = providers.mapNotNull { manager.getLastKnownLocation(it)?.toFix() }
            val elapsed = SystemClock.elapsedRealtime()
            val fix = freshestCachedFix(cached, elapsed) ?: return result("timeout")
            result("captured", fix, elapsed)
        } catch (_: SecurityException) { result("denied") }
          catch (_: IllegalArgumentException) { result("unavailable") }
    }
    @SuppressLint("MissingPermission") // Checked at entry; revocation during the request is handled above.
    private suspend fun current(provider: String): Location? = suspendCancellableCoroutine { continuation ->
        val cancellation = CancellationSignal()
        continuation.invokeOnCancellation { cancellation.cancel() }
        LocationManagerCompat.getCurrentLocation(manager, provider, cancellation, ContextCompat.getMainExecutor(context)) {
            if (continuation.isActive) continuation.resume(it)
        }
    }
}
