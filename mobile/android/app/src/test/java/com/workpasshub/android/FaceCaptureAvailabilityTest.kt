package com.workpasshub.android

import com.workpasshub.android.data.FaceCapabilities
import com.workpasshub.android.ui.FaceCaptureAvailability
import com.workpasshub.android.ui.faceCaptureAvailability
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Test

class FaceCaptureAvailabilityTest {
    @Test fun livenessRequirementIsNotInferredFromServiceAvailability() {
        assertEquals(FaceCaptureAvailability.REQUIRED_UNAVAILABLE, faceCaptureAvailability(FaceCapabilities(requireLiveness = true)))
        assertEquals(FaceCaptureAvailability.READY, faceCaptureAvailability(FaceCapabilities(requireLiveness = true, livenessAvailable = true)))
        assertEquals(FaceCaptureAvailability.OPTIONAL_LIVENESS, faceCaptureAvailability(FaceCapabilities(requireLiveness = false, livenessAvailable = true)))
        assertEquals(FaceCaptureAvailability.OPTIONAL_LIVENESS, faceCaptureAvailability(FaceCapabilities(requireLiveness = false)))
        val olderResponse = Json { ignoreUnknownKeys = true }.decodeFromString<FaceCapabilities>("""{"configured":true,"recognitionReady":true,"livenessAvailable":true}""")
        assertEquals(FaceCaptureAvailability.UNKNOWN, faceCaptureAvailability(olderResponse))
    }
}
