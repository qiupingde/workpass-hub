package com.workpasshub.android

import com.workpasshub.android.ui.FaceLocationEntryAction
import com.workpasshub.android.ui.faceLocationEntryAction
import com.workpasshub.android.ui.faceLocationWasRequested
import org.junit.Assert.assertEquals
import org.junit.Test

class FaceLocationEntryTest {
    @Test fun firstPermissionRequestAndSubsequentEntryUseDistinctActions() {
        assertEquals(FaceLocationEntryAction.REQUEST_PERMISSION, faceLocationEntryAction(permissionGranted = false, previouslyRequested = false))
        assertEquals(FaceLocationEntryAction.REFRESH_SITES, faceLocationEntryAction(permissionGranted = false, previouslyRequested = true))
        assertEquals(FaceLocationEntryAction.REFRESH_SITES, faceLocationEntryAction(permissionGranted = true, previouslyRequested = false))
        assertEquals(FaceLocationEntryAction.REFRESH_SITES, faceLocationEntryAction(permissionGranted = true, previouslyRequested = true))
    }
    @Test fun priorSystemDenialAndUnavailablePreferencesFailQuietly() {
        assertEquals(false, faceLocationWasRequested(stored = false, systemRationale = false))
        assertEquals(true, faceLocationWasRequested(stored = false, systemRationale = true))
        assertEquals(true, faceLocationWasRequested(stored = true, systemRationale = false))
        assertEquals(true, faceLocationWasRequested(stored = null, systemRationale = false))
    }

}
