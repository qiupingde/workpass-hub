package com.workpasshub.android.data

import android.graphics.BitmapFactory
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import java.io.ByteArrayInputStream
import androidx.exifinterface.media.ExifInterface
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/** Input bytes come from the authorized private-attachment endpoint. No raw text is saved. */
internal suspend fun recognizeClaimReceipt(bytes: ByteArray): ReceiptCandidates = withContext(Dispatchers.Default) {
    require(bytes.isNotEmpty() && bytes.size <= 3 * 1024 * 1024)
    val header = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, header)
    require(header.outMimeType in listOf("image/jpeg", "image/png"))
    require(header.outWidth in 1..10000 && header.outHeight in 1..10000 && header.outWidth.toLong() * header.outHeight <= 24_000_000)
    val sample = generateSequence(1) { it * 2 }.first { maxOf(header.outWidth, header.outHeight) / it <= 3200 }
    val bitmap = requireNotNull(BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample }))
    val rotation = runCatching { when (ExifInterface(ByteArrayInputStream(bytes)).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)) {
        ExifInterface.ORIENTATION_ROTATE_90 -> 90
        ExifInterface.ORIENTATION_ROTATE_180 -> 180
        ExifInterface.ORIENTATION_ROTATE_270 -> 270
        else -> 0
    } }.getOrDefault(0)
    val recognizer = try { TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS) } catch (e: Exception) { bitmap.recycle(); throw e }
    suspendCancellableCoroutine { continuation ->
        try {
            recognizer.process(InputImage.fromBitmap(bitmap, rotation)).addOnCompleteListener { task ->
                try {
                    if (continuation.isActive) {
                        if (task.isSuccessful) {
                            val candidate = runCatching { receiptCandidates(task.result.text) }
                            candidate.fold({ continuation.resume(it) }, { continuation.resumeWithException(it) })
                        } else continuation.resumeWithException(IllegalStateException("recognition_failed"))
                    }
                } finally { recognizer.close(); bitmap.recycle() }
            }
        } catch (e: Exception) {
            recognizer.close(); bitmap.recycle()
            if (continuation.isActive) continuation.resumeWithException(e)
        }
    }
}
