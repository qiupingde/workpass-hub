package com.workpasshub.android.ui

import com.workpasshub.android.data.FaceCapabilities

internal enum class FaceCaptureAvailability { READY, OPTIONAL_LIVENESS, REQUIRED_UNAVAILABLE, UNKNOWN }

internal fun faceCaptureAvailability(value: FaceCapabilities): FaceCaptureAvailability = when (value.requireLiveness) {
    true -> if (value.livenessAvailable) FaceCaptureAvailability.READY else FaceCaptureAvailability.REQUIRED_UNAVAILABLE
    false -> FaceCaptureAvailability.OPTIONAL_LIVENESS
    null -> FaceCaptureAvailability.UNKNOWN
}
