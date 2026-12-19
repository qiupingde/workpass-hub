package com.workpasshub.android.ui

import com.workpasshub.android.i18n.inlineText

import android.Manifest
import android.app.Activity
import android.content.ContextWrapper
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.net.Uri
import android.provider.Settings
import android.util.Size
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageCapture
import androidx.camera.core.ImageCaptureException
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.exifinterface.media.ExifInterface
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.Observer
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.workpasshub.android.R
import com.workpasshub.android.data.FaceCaptureFiles
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.concurrent.Executors

@OptIn(ExperimentalMaterial3Api::class)
@Composable internal fun FaceCaptureScreen(state: WorkPassState, model: WorkPassViewModel) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    var permission by remember { mutableStateOf(ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) }
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { permission = it }
    var consent by remember(state.faceSession?.sessionId) { mutableStateOf(false) }
    val locationLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { model.submitFace(consent) }
    val discoveryLocationLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { model.refreshFaceSites() }
    // This stores only whether the app has asked before, never location or identity.
    val promptHistory = remember(context) { runCatching { FaceLocationPromptHistory(context.applicationContext.getSharedPreferences("face_location_prompt", Context.MODE_PRIVATE)) }.getOrNull() }
    val rememberPrompt = { promptHistory?.markRequested(); Unit }
    val refreshLocation = { rememberPrompt(); discoveryLocationLauncher.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)) }
    FaceLocationEntryEffect(
        purpose = state.facePurpose,
        hasSession = state.faceSession != null,
        hasLocation = state.faceSites.location != null,
        permissionGranted = { listOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION).any { ContextCompat.checkSelfPermission(context, it) == PackageManager.PERMISSION_GRANTED } },
        // If storage is unavailable, fail quiet and let the employee request explicitly.
        previouslyRequested = {
            val stored = runCatching { promptHistory?.wasRequested() }.getOrNull()
            val activity = context.facePermissionActivity()
            val rationale = activity == null || listOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION).any { ActivityCompat.shouldShowRequestPermissionRationale(activity, it) }
            if (stored == false && rationale) runCatching { promptHistory?.markRequested() }
            faceLocationWasRequested(stored, rationale)
        },
        requestPermission = refreshLocation,
        refreshSites = { model.refreshFaceSites() },
    )
    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) permission = ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
            if (event == Lifecycle.Event.ON_STOP) model.cancelForegroundFaceCapture()
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }
    BackHandler(enabled = !state.faceSubmitting, onBack = model::closeFace)
    Scaffold(topBar = { TopAppBar(title = { Text(stringResource(R.string.face_capture_title)) }, navigationIcon = { IconButton(onClick = model::closeFace, enabled = !state.faceSubmitting) { Icon(Icons.AutoMirrored.Filled.ArrowBack, stringResource(R.string.back)) } }) }) { padding ->
        Column(Modifier.padding(padding).fillMaxSize().verticalScroll(rememberScrollState()).padding(20.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            if (state.faceSubmitting) LinearProgressIndicator(Modifier.fillMaxWidth())
            if (state.facePurpose in setOf("clock_in", "clock_out") &&
                (state.faceSession != null || state.faceSites.discovery != null || state.faceSites.fixedClockOutSite != null) &&
                state.attendanceConfiguration?.faceReviewRequired == true) {
                Box(Modifier.testTag("face-review-policy-notice")) { Notice(stringResource(R.string.attendance_face_review_notice)) }
            }
            when {
                state.faceSession == null && state.facePurpose in setOf("clock_in", "clock_out") -> FaceSitePicker(
                    state.faceSites, state.busy, refreshLocation, { model.refreshFaceSites(append = true) },
                    model::selectFaceSite, model::continueFaceAtSelectedSite,
                    { context.startActivity(Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS)) },
                    { context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${context.packageName}"))) },
                )
                state.faceSession == null && state.busy -> LinearProgressIndicator(Modifier.fillMaxWidth())
                state.faceSession == null -> { Notice(stringResource(R.string.face_expired_hint)); Button(onClick = model::closeFace) { Text(stringResource(R.string.back)) } }
                !permission -> {
                    Notice(stringResource(R.string.camera_permission))
                    Button(onClick = { launcher.launch(Manifest.permission.CAMERA) }, modifier = Modifier.fillMaxWidth()) { Text(stringResource(R.string.allow_camera)) }
                    OutlinedButton(onClick = { context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${context.packageName}"))) }, modifier = Modifier.fillMaxWidth()) { Text(stringResource(R.string.open_settings)) }
                }
                else -> {
                    Text(stringResource(R.string.face_capture_hint))
                    val bytes = state.photo
                    if (bytes == null) CameraPreview(onPhoto = { model.photoCaptured(it, state.faceSession.sessionId) }, onError = model::showError)
                    else {
                        val bitmap = remember(bytes) { BitmapFactory.decodeByteArray(bytes, 0, bytes.size) }
                        if (bitmap != null) Image(bitmap.asImageBitmap(), stringResource(R.string.photo_description), Modifier.fillMaxWidth().height(380.dp).clip(RoundedCornerShape(20.dp)), contentScale = ContentScale.Fit)
                        if (state.faceSession.purpose == "enroll") {
                            Notice(stringResource(R.string.face_review_hint))
                            Text(stringResource(R.string.face_notice), style = MaterialTheme.typography.bodySmall)
                            Row(verticalAlignment = Alignment.CenterVertically) { Checkbox(consent, { consent = it }, enabled = !state.faceSubmitting); Text(stringResource(R.string.face_consent), Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium) }
                        }
                        else Notice(inlineText(R.string.inline_a_single_foreground_location_reading_accom_b550d901))
                        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            OutlinedButton(onClick = model::retakePhoto, enabled = !state.faceSubmitting, modifier = Modifier.weight(1f)) { Text(stringResource(R.string.retake)) }
                            Button(onClick = { if (state.faceSession.purpose == "enroll") model.submitFace(consent) else { rememberPrompt(); locationLauncher.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)) } }, enabled = !state.faceSubmitting && (state.faceSession.purpose != "enroll" || consent), modifier = Modifier.weight(1f)) { Text(stringResource(R.string.submit_photo)) }
                        }
                    }
                }
            }
        }
    }
}

@Composable internal fun CameraPreview(onPhoto: (ByteArray) -> Unit, onError: (String) -> Unit) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val currentPhoto by rememberUpdatedState(onPhoto)
    val currentError by rememberUpdatedState(onError)
    val preview = remember { PreviewView(context).apply { implementationMode = PreviewView.ImplementationMode.COMPATIBLE; scaleType = PreviewView.ScaleType.FIT_CENTER } }
    val capture = remember { ImageCapture.Builder().setCaptureMode(ImageCapture.CAPTURE_MODE_MINIMIZE_LATENCY).setTargetResolution(Size(1280, 960)).build() }
    val executor = remember { Executors.newSingleThreadExecutor() }
    val main = remember { ContextCompat.getMainExecutor(context) }
    var ready by remember { mutableStateOf(false) }
    var capturing by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    DisposableEffect(lifecycleOwner, preview) {
        val future = ProcessCameraProvider.getInstance(context)
        var disposed = false
        var provider: ProcessCameraProvider? = null
        val streamObserver = Observer<PreviewView.StreamState> { ready = it == PreviewView.StreamState.STREAMING }
        preview.previewStreamState.observe(lifecycleOwner, streamObserver)
        val listener = Runnable {
            if (!disposed) try {
                provider = future.get()
                val feed = Preview.Builder().build().also { it.setSurfaceProvider(preview.surfaceProvider) }
                provider!!.unbindAll()
                provider!!.bindToLifecycle(lifecycleOwner, CameraSelector.DEFAULT_FRONT_CAMERA, feed, capture)
            } catch (_: Exception) { failed = true }
        }
        future.addListener(listener, main)
        onDispose { disposed = true; preview.previewStreamState.removeObserver(streamObserver); provider?.unbindAll(); executor.shutdown() }
    }
    if (failed) Notice(stringResource(R.string.face_camera_unavailable))
    else AndroidView(factory = { preview }, modifier = Modifier.fillMaxWidth().height(380.dp).clip(RoundedCornerShape(20.dp)))
    Button(onClick = {
        capturing = true
        val file = runCatching { FaceCaptureFiles.create(context.cacheDir) }.getOrElse {
            capturing = false
            currentError("face_camera_unavailable")
            return@Button
        }
        try {
            capture.takePicture(ImageCapture.OutputFileOptions.Builder(file).build(), executor, object : ImageCapture.OnImageSavedCallback {
                override fun onImageSaved(result: ImageCapture.OutputFileResults) {
                    val prepared = try { runCatching { prepareFacePhoto(file) } } finally { file.delete() }
                    main.execute { capturing = false; prepared.fold(onSuccess = currentPhoto, onFailure = { currentError("photo_too_large") }) }
                }
                override fun onError(exception: ImageCaptureException) { file.delete(); main.execute { capturing = false; currentError("face_camera_unavailable") } }
            })
        } catch (_: Exception) {
            file.delete()
            capturing = false
            currentError("face_camera_unavailable")
        }
    }, enabled = ready && !capturing, modifier = Modifier.fillMaxWidth().height(52.dp)) {
        if (capturing) CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp, color = MaterialTheme.colorScheme.onPrimary) else Text(stringResource(R.string.capture))
    }
}

/** Normalize orientation, remove EXIF and bound a JPEG before it leaves the device. */
internal fun prepareFacePhoto(file: File): ByteArray {
    val raw = BitmapFactory.decodeFile(file.absolutePath) ?: error("Invalid image")
    val exif = ExifInterface(file)
    val matrix = Matrix().apply { postRotate(exif.rotationDegrees.toFloat()); if (exif.isFlipped) postScale(-1f, 1f) }
    var bitmap = Bitmap.createBitmap(raw, 0, 0, raw.width, raw.height, matrix, true)
    if (bitmap !== raw) raw.recycle()
    val scale = minOf(1f, 960f / maxOf(bitmap.width, bitmap.height))
    if (scale < 1f) {
        val scaled = Bitmap.createScaledBitmap(bitmap, (bitmap.width * scale).toInt().coerceAtLeast(1), (bitmap.height * scale).toInt().coerceAtLeast(1), true)
        if (scaled !== bitmap) bitmap.recycle()
        bitmap = scaled
    }
    try {
        for (quality in listOf(88, 78, 68, 58, 48)) {
            val out = ByteArrayOutputStream()
            check(bitmap.compress(Bitmap.CompressFormat.JPEG, quality, out))
            if (out.size() <= 500_000) return out.toByteArray()
        }
        error("photo_too_large")
    } finally { bitmap.recycle() }
}

private tailrec fun Context.facePermissionActivity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.facePermissionActivity()
    else -> null
}
