package com.workpasshub.android

import android.Manifest
import android.content.pm.PackageManager
import android.graphics.BitmapFactory
import androidx.activity.compose.setContent
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.core.content.ContextCompat
import androidx.exifinterface.media.ExifInterface
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.workpasshub.android.ui.CameraPreview
import com.workpasshub.android.ui.WorkPassTheme
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.io.ByteArrayInputStream
import java.util.concurrent.atomic.AtomicReference

/** Uses the emulator's virtual front camera. No photo is uploaded or used for face recognition. */
@RunWith(AndroidJUnit4::class)
class FaceCameraPreviewApi26Test {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

    @Test fun virtualFrontCameraCapturesAndRestartsWithoutMetadataOrTemporaryFile() {
        val activity = compose.activity
        assertEquals(PackageManager.PERMISSION_GRANTED, ContextCompat.checkSelfPermission(activity, Manifest.permission.CAMERA))
        val captured = AtomicReference<ByteArray?>()
        val error = AtomicReference<String?>()
        val cameraVisible = mutableStateOf(true)
        compose.activityRule.scenario.onActivity {
            it.setContent { WorkPassTheme { if (cameraVisible.value) CameraPreview(onPhoto = { image -> captured.set(image); cameraVisible.value = false }, onError = { value -> error.set(value) }) } }
        }
        val captureText = activity.getString(R.string.capture)
        compose.waitUntil(60_000) { compose.onAllNodes(hasText(captureText) and isEnabled()).fetchSemanticsNodes().isNotEmpty() || error.get() != null }
        assertNull(error.get())
        compose.onNodeWithText(captureText).performClick()
        compose.waitUntil(60_000) { captured.get() != null || error.get() != null }
        assertNull(error.get())
        val bytes = requireNotNull(captured.get())
        assertTrue(bytes.size in 1..500_000)
        val image = requireNotNull(BitmapFactory.decodeByteArray(bytes, 0, bytes.size))
        assertTrue(image.width > 0 && image.height > 0)
        image.recycle()
        val exif = ExifInterface(ByteArrayInputStream(bytes))
        assertNull(exif.getAttribute(ExifInterface.TAG_GPS_LATITUDE))
        assertNull(exif.getAttribute(ExifInterface.TAG_GPS_LONGITUDE))
        assertNull(exif.getAttribute(ExifInterface.TAG_DATETIME_ORIGINAL))
        assertTrue(activity.cacheDir.listFiles().orEmpty().none { it.name.startsWith("face-capture-") })
        compose.waitForIdle()
        compose.onNodeWithText(captureText).assertDoesNotExist()
        compose.runOnIdle { captured.set(null); cameraVisible.value = true }
        compose.waitUntil(60_000) { compose.onAllNodes(hasText(captureText) and isEnabled()).fetchSemanticsNodes().isNotEmpty() || error.get() != null }
        assertNull(error.get())
        compose.onNodeWithText(captureText).performClick()
        compose.waitUntil(60_000) { captured.get() != null || error.get() != null }
        assertNull(error.get())
        assertTrue(requireNotNull(captured.get()).size in 1..500_000)
        assertTrue(activity.cacheDir.listFiles().orEmpty().none { it.name.startsWith("face-capture-") })
    }
}
