package com.workpasshub.android.data

import kotlinx.coroutines.suspendCancellableCoroutine
import okhttp3.Call
import okhttp3.Callback
import okhttp3.Response
import java.io.ByteArrayOutputStream
import java.io.IOException
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

internal data class HttpTextResponse(val status: Int, val body: String, val retryAfter: String?, val language: String? = null)
internal data class HttpBytesResponse(val status: Int, val body: ByteArray, val retryAfter: String?, val language: String? = null, val contentType: String? = null)

/** Cancellation closes the actual call, including a response whose body is still arriving. */
internal suspend fun Call.awaitText(limit: Int = 4 * 1024 * 1024): HttpTextResponse = awaitBytes(limit).let { HttpTextResponse(it.status, it.body.toString(Charsets.UTF_8).ifBlank { "{}" }, it.retryAfter, it.language) }
internal suspend fun Call.awaitBytes(limit: Int = 4 * 1024 * 1024): HttpBytesResponse = suspendCancellableCoroutine { continuation ->
    continuation.invokeOnCancellation { cancel() }
    enqueue(object : Callback {
        override fun onFailure(call: Call, error: IOException) {
            if (continuation.isActive) continuation.resumeWithException(error)
        }
        override fun onResponse(call: Call, response: Response) {
            val result = runCatching {
                response.use {
                    val bytes = ByteArrayOutputStream()
                    response.body?.byteStream()?.use { input ->
                        val buffer = ByteArray(8192)
                        while (true) {
                            val count = input.read(buffer)
                            if (count < 0) break
                            if (bytes.size() + count > limit) throw ApiException("response_too_large", response.code)
                            bytes.write(buffer, 0, count)
                        }
                    }
                    // Keep response-language provenance across an app-language change without replaying the call.
                    val language = sequenceOf(response.header("Content-Language"), response.request.header("X-Hr-Locale"))
                        .filterNotNull().map { java.util.Locale.forLanguageTag(it).language }
                        .firstOrNull { tag -> com.workpasshub.android.i18n.AppLanguage.entries.any { it.tag == tag && it != com.workpasshub.android.i18n.AppLanguage.SYSTEM } }
                    HttpBytesResponse(response.code, bytes.toByteArray(), response.header("Retry-After"), language, response.header("Content-Type"))
                }
            }
            if (continuation.isActive) result.fold(continuation::resume, continuation::resumeWithException)
        }
    })
}
